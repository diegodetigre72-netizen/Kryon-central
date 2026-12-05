require('dotenv').config();
const path = require('path');
const fs = require('fs');
const express = require('express');
const multer = require('multer');
const { createClient } = require('@supabase/supabase-js');

const app = express();
const PORT = process.env.PORT || 3000;
const BUCKET = process.env.SUPABASE_BUCKET || 'boveda-kryon';

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
  console.warn(
    '[KRYON NUBE] Falta configurar SUPABASE_URL o SUPABASE_SERVICE_ROLE_KEY en el archivo .env'
  );
}

const supabase =
  SUPABASE_URL && SUPABASE_SERVICE_ROLE_KEY
    ? createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
        auth: { persistSession: false, autoRefreshToken: false }
      })
    : null;

const PERFIL_LOCAL_PATH = path.join(__dirname, 'perfil_usuario.json');

function leerPerfilLocal() {
  try {
    if (fs.existsSync(PERFIL_LOCAL_PATH)) {
      return JSON.parse(fs.readFileSync(PERFIL_LOCAL_PATH, 'utf8'));
    }
  } catch {}
  return {
    username: 'admin',
    nombre: '',
    apellido: '',
    rol: 'Administrador'
  };
}

function guardarPerfilLocal(perfil) {
  fs.writeFileSync(PERFIL_LOCAL_PATH, JSON.stringify(perfil, null, 2), 'utf8');
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 50 * 1024 * 1024
  }
});

app.use(express.json({ limit: '15mb' }));
app.use(express.static(path.join(__dirname, 'public')));

app.get('/KRYON.html', (_req, res) => {
  const htmlPath = path.join(__dirname, 'public', 'index.html');
  if (fs.existsSync(htmlPath)) {
    return res.sendFile(htmlPath);
  }
  return res.status(404).send('KRYON.html no encontrado');
});

function sanitizeSegment(value, fallback = 'general') {
  const clean = String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '');
  return clean || fallback;
}

function requireSupabase(res) {
  if (!supabase) {
    res.status(500).json({
      error:
        'Supabase no esta configurado. Completa SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY en .env'
    });
    return false;
  }
  return true;
}

async function guardarBufferEnBoveda({
  buffer,
  nombreArchivo,
  mimeType,
  ambito,
  clienteId,
  categoria,
  titulo,
  periodo,
  observaciones
}) {
  const ambitoNorm = ambito === 'cliente' ? 'cliente' : 'propio';
  const catNorm = String(categoria || 'otro').trim();
  const perNorm = String(periodo || '').trim();
  const obsNorm = String(observaciones || '').trim();

  let cliIdNorm = null;
  let entidadNombre = 'Mi Documentacion';

  if (ambitoNorm === 'cliente') {
    cliIdNorm = String(clienteId || '').trim();
    if (!cliIdNorm) {
      throw new Error('Seleccione un cliente para guardar en su carpeta.');
    }
    const { data: cliente, error: errCliente } = await supabase
      .from('clientes')
      .select('id, nombre')
      .eq('id', cliIdNorm)
      .single();

    if (errCliente || !cliente) {
      throw new Error('El cliente seleccionado no existe.');
    }
    entidadNombre = cliente.nombre;
  }

  const tituloNorm =
    String(titulo || '').trim() ||
    path.parse(nombreArchivo).name ||
    'Documento generado';

  const safeFileName = sanitizeSegment(nombreArchivo, 'documento');
  const carpetaRaiz =
    ambitoNorm === 'propio' ? 'mi-documentacion' : `clientes/${sanitizeSegment(cliIdNorm)}`;
  const storagePath = `${carpetaRaiz}/${sanitizeSegment(catNorm)}/${Date.now()}-${safeFileName}`;

  const { error: uploadError } = await supabase.storage
    .from(BUCKET)
    .upload(storagePath, buffer, {
      contentType: mimeType || 'application/octet-stream',
      upsert: false
    });

  if (uploadError) {
    throw new Error('Error subiendo archivo a Storage: ' + uploadError.message);
  }

  const { data: docRecord, error: dbError } = await supabase
    .from('documentos')
    .insert({
      ambito: ambitoNorm,
      cliente_id: cliIdNorm,
      entidad_nombre: entidadNombre,
      categoria: catNorm,
      titulo: tituloNorm,
      periodo: perNorm,
      observaciones: obsNorm,
      nombre_archivo: nombreArchivo,
      storage_path: storagePath,
      mime_type: mimeType || 'application/octet-stream',
      tamano_bytes: buffer.length || 0
    })
    .select()
    .single();

  if (dbError) {
    await supabase.storage.from(BUCKET).remove([storagePath]);
    throw new Error('Error guardando registro en base de datos: ' + dbError.message);
  }

  return docRecord;
}

// Obtener y guardar perfil de usuario (username, nombre, apellido, rol)
app.get('/api/usuario', async (req, res) => {
  const username = String(req.query.username || 'admin').trim() || 'admin';
  const local = leerPerfilLocal();

  if (supabase) {
    const { data, error } = await supabase
      .from('usuarios')
      .select('*')
      .eq('username', username)
      .maybeSingle();

    if (!error && data) {
      return res.json(data);
    }
  }

  return res.json({
    ...local,
    username
  });
});

app.put('/api/usuario', async (req, res) => {
  const username = String(req.body.username || 'admin').trim() || 'admin';
  const nombre = String(req.body.nombre || '').trim();
  const apellido = String(req.body.apellido || '').trim();
  const rol = String(req.body.rol || 'Operador').trim() || 'Operador';

  const perfil = {
    username,
    nombre,
    apellido,
    rol,
    actualizado_en: new Date().toISOString()
  };

  guardarPerfilLocal(perfil);

  if (supabase) {
    const { data, error } = await supabase
      .from('usuarios')
      .upsert(perfil, { onConflict: 'username' })
      .select()
      .single();

    if (!error && data) {
      return res.json(data);
    }
  }

  return res.json(perfil);
});

app.get('/api/nube/estado', async (_req, res) => {
  if (!supabase) {
    return res.json({
      conectado: false,
      mensaje: 'Falta configurar .env'
    });
  }

  const { error } = await supabase.from('documentos').select('id').limit(1);
  if (error) {
    return res.status(500).json({
      conectado: false,
      mensaje: 'Error Supabase: ' + error.message
    });
  }

  return res.json({
    conectado: true,
    bucket: BUCKET,
    mensaje: 'NUBE ACTIVA'
  });
});

app.post('/api/comandos/ejecutar', async (req, res) => {
  const cmd = String(req.body.comando || '').trim().toLowerCase();

  if (cmd === 'diagnostico') {
    const envExiste = fs.existsSync(path.join(__dirname, '.env'));
    const htmlExiste = fs.existsSync(path.join(__dirname, 'public', 'index.html'));
    const perfil = leerPerfilLocal();
    const nombreCompleto = `${perfil.nombre || ''} ${perfil.apellido || ''}`.trim() || 'Sin nombre/apellido';

    let nubeOk = false;
    let totalDocs = 0;
    let totalClientes = 0;

    if (supabase) {
      const rDocs = await supabase.from('documentos').select('id', { count: 'exact', head: true });
      const rCli = await supabase.from('clientes').select('id', { count: 'exact', head: true });
      if (!rDocs.error && !rCli.error) {
        nubeOk = true;
        totalDocs = rDocs.count || 0;
        totalClientes = rCli.count || 0;
      }
    }

    return res.json({
      ok: true,
      resumen: `Usuario: ${nombreCompleto} (${perfil.rol || 'Sin rol'}) | Puerto ${PORT} | .env: ${envExiste ? 'OK' : 'FALTA'} | Nube: ${nubeOk ? `ACTIVA (${totalClientes} clientes, ${totalDocs} docs)` : 'PENDIENTE'}`
    });
  }

  if (cmd === 'respaldo_json') {
    if (!requireSupabase(res)) return;
    const { data: clientes } = await supabase.from('clientes').select('*');
    const { data: documentos } = await supabase.from('documentos').select('*');
    const backupDir = path.join(__dirname, 'respaldos');
    fs.mkdirSync(backupDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const filePath = path.join(backupDir, `respaldo_kryon_${stamp}.json`);
    fs.writeFileSync(
      filePath,
      JSON.stringify({ generado_en: new Date().toISOString(), clientes: clientes || [], documentos: documentos || [] }, null, 2),
      'utf8'
    );
    return res.json({
      ok: true,
      resumen: `Respaldo guardado en: respaldos/${path.basename(filePath)}`
    });
  }

  return res.status(400).json({ error: 'Comando no reconocido.' });
});

app.get('/api/clientes', async (_req, res) => {
  if (!requireSupabase(res)) return;

  const { data, error } = await supabase
    .from('clientes')
    .select('*')
    .order('nombre', { ascending: true });

  if (error) return res.status(500).json({ error: error.message });
  return res.json(data || []);
});

app.post('/api/clientes', async (req, res) => {
  if (!requireSupabase(res)) return;

  const nombre = String(req.body.nombre || '').trim();
  if (!nombre) {
    return res.status(400).json({ error: 'El nombre del cliente es obligatorio.' });
  }

  const codigoBase = sanitizeSegment(req.body.codigo || nombre, 'CLI').toUpperCase().slice(0, 16);
  const codigo = `${codigoBase}-${Date.now().toString().slice(-4)}`;

  const { data, error } = await supabase
    .from('clientes')
    .insert({
      codigo,
      nombre,
      rubro: String(req.body.rubro || '').trim(),
      contacto: String(req.body.contacto || '').trim(),
      notas: String(req.body.notas || '').trim()
    })
    .select()
    .single();

  if (error) return res.status(500).json({ error: error.message });
  return res.status(201).json(data);
});

app.get('/api/documentos', async (req, res) => {
  if (!requireSupabase(res)) return;

  let query = supabase
    .from('documentos')
    .select('*')
    .order('subido_en', { ascending: false });

  if (req.query.ambito === 'propio' || req.query.ambito === 'cliente') {
    query = query.eq('ambito', req.query.ambito);
  }
  if (req.query.cliente_id) {
    query = query.eq('cliente_id', req.query.cliente_id);
  }
  if (req.query.categoria && req.query.categoria !== 'todas') {
    query = query.eq('categoria', req.query.categoria);
  }

  const { data, error } = await query;
  if (error) return res.status(500).json({ error: error.message });

  let rows = data || [];
  const q = String(req.query.q || '').trim().toLowerCase();
  if (q) {
    rows = rows.filter(
      (doc) =>
        String(doc.titulo || '').toLowerCase().includes(q) ||
        String(doc.nombre_archivo || '').toLowerCase().includes(q) ||
        String(doc.entidad_nombre || '').toLowerCase().includes(q) ||
        String(doc.periodo || '').toLowerCase().includes(q) ||
        String(doc.observaciones || '').toLowerCase().includes(q)
    );
  }

  return res.json(rows);
});

app.post('/api/documentos', upload.single('archivo'), async (req, res) => {
  if (!requireSupabase(res)) return;

  if (!req.file) {
    return res.status(400).json({ error: 'Debe seleccionar un archivo para subir.' });
  }

  try {
    const docRecord = await guardarBufferEnBoveda({
      buffer: req.file.buffer,
      nombreArchivo: req.file.originalname,
      mimeType: req.file.mimetype || 'application/octet-stream',
      ambito: req.body.ambito,
      clienteId: req.body.cliente_id,
      categoria: req.body.categoria,
      titulo: req.body.titulo,
      periodo: req.body.periodo,
      observaciones: req.body.observaciones
    });
    return res.status(201).json(docRecord);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

app.post('/api/documentos/generado', async (req, res) => {
  if (!requireSupabase(res)) return;

  const nombreArchivo = String(req.body.nombre_archivo || '').trim();
  const contenidoBase64 = String(req.body.contenido_base64 || '').trim();
  if (!nombreArchivo || !contenidoBase64) {
    return res.status(400).json({ error: 'Falta nombre de archivo o contenido generado.' });
  }

  try {
    const buffer = Buffer.from(contenidoBase64, 'base64');
    const docRecord = await guardarBufferEnBoveda({
      buffer,
      nombreArchivo,
      mimeType: req.body.mime_type || 'application/octet-stream',
      ambito: req.body.ambito,
      clienteId: req.body.cliente_id,
      categoria: req.body.categoria,
      titulo: req.body.titulo,
      periodo: req.body.periodo,
      observaciones: req.body.observaciones
    });
    return res.status(201).json(docRecord);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

app.get('/api/documentos/:id/descarga', async (req, res) => {
  if (!requireSupabase(res)) return;

  const { data: doc, error: findErr } = await supabase
    .from('documentos')
    .select('id, nombre_archivo, storage_path')
    .eq('id', req.params.id)
    .single();

  if (findErr || !doc) {
    return res.status(404).json({ error: 'Documento no encontrado.' });
  }

  const { data: signed, error: signErr } = await supabase.storage
    .from(BUCKET)
    .createSignedUrl(doc.storage_path, 60, {
      download: doc.nombre_archivo
    });

  if (signErr || !signed?.signedUrl) {
    return res.status(500).json({ error: 'No se pudo generar el enlace de descarga.' });
  }

  return res.json({ url: signed.signedUrl, nombre_archivo: doc.nombre_archivo });
});

app.delete('/api/documentos/:id', async (req, res) => {
  if (!requireSupabase(res)) return;

  const { data: doc, error: findErr } = await supabase
    .from('documentos')
    .select('id, storage_path')
    .eq('id', req.params.id)
    .single();

  if (findErr || !doc) {
    return res.status(404).json({ error: 'Documento no encontrado.' });
  }

  const { error: remErr } = await supabase.storage.from(BUCKET).remove([doc.storage_path]);
  if (remErr) {
    return res.status(500).json({ error: 'Error eliminando en Storage: ' + remErr.message });
  }

  const { error: delErr } = await supabase.from('documentos').delete().eq('id', doc.id);
  if (delErr) {
    return res.status(500).json({ error: 'Error eliminando registro: ' + delErr.message });
  }

  return res.json({ ok: true });
});

app.listen(PORT, () => {
  console.log(`KRYON Comando Central v5 corriendo en http://localhost:${PORT}/KRYON.html`);
});

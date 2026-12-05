-- =====================================================================
-- KRYON COMANDO CENTRAL v5 — BOVEDA DOCUMENTAL, USUARIO Y COMANDOS EN NUBE
-- =====================================================================

create extension if not exists "pgcrypto";

create table if not exists public.usuarios (
  id uuid primary key default gen_random_uuid(),
  username text unique not null,
  nombre text not null default '',
  apellido text not null default '',
  rol text not null default 'Operador',
  actualizado_en timestamptz not null default now()
);

create table if not exists public.clientes (
  id uuid primary key default gen_random_uuid(),
  codigo text unique not null,
  nombre text not null,
  rubro text default '',
  contacto text default '',
  notas text default '',
  creado_en timestamptz not null default now()
);

create table if not exists public.documentos (
  id uuid primary key default gen_random_uuid(),
  ambito text not null check (ambito in ('propio', 'cliente')),
  cliente_id uuid references public.clientes(id) on delete cascade,
  entidad_nombre text not null,
  categoria text not null check (
    categoria in (
      'legajo',
      'recibo_sueldo',
      'factura',
      'escaneo',
      'pdf',
      'word',
      'excel',
      'otro'
    )
  ),
  titulo text not null,
  periodo text default '',
  observaciones text default '',
  nombre_archivo text not null,
  storage_path text not null unique,
  mime_type text default 'application/octet-stream',
  tamano_bytes bigint not null default 0,
  subido_en timestamptz not null default now()
);

create index if not exists idx_documentos_ambito on public.documentos(ambito);
create index if not exists idx_documentos_cliente_id on public.documentos(cliente_id);
create index if not exists idx_documentos_categoria on public.documentos(categoria);
create index if not exists idx_documentos_subido_en on public.documentos(subido_en desc);

insert into storage.buckets (id, name, public)
values ('boveda-kryon', 'boveda-kryon', false)
on conflict (id) do nothing;

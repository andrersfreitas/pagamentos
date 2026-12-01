create or replace function public.novatrans_sync(changes jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  change jsonb;
  previous jsonb;
  saved jsonb;
  records jsonb := '[]';
  record_id uuid;
  operation text;
begin
  if auth.uid() is null or coalesce(auth.jwt()->'app_metadata'->>'novatrans_role', '') <> 'adm' then
    raise exception 'Acesso negado' using errcode = '42501';
  end if;
  if jsonb_typeof(changes) is distinct from 'array' then
    raise exception 'Lote inválido' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(82612026);
  for change in select value from jsonb_array_elements(changes) loop
    saved := null;
    record_id := (change->>'id')::uuid;
    operation := coalesce(change->>'operation', 'save');
    if operation not in ('delete', 'save') or (operation = 'delete' and record_id is null)
       or (operation = 'save' and jsonb_typeof(change->'data') is distinct from 'object') then
      raise exception 'Operação inválida' using errcode = '22023';
    end if;
    if change->>'table' = 'consolidado' then
      if record_id is null then
        insert into public.consolidado (doc, tipo, em, venc, pgto, val, vei, cancelado)
        select doc, tipo, em, venc, pgto, val, vei, cancelado from jsonb_populate_record(null::public.consolidado, change->'data')
        returning to_jsonb(consolidado) into saved;
      else
        select jsonb_build_object('doc', r.doc, 'tipo', r.tipo, 'em', r.em, 'venc', r.venc, 'pgto', r.pgto, 'val', r.val, 'vei', r.vei, 'cancelado', r.cancelado)
        into previous from public.consolidado r where r.id = record_id for update;
        if previous is null or previous is distinct from (change->'before') then
          raise exception 'Conflito de edição' using errcode = '40001';
        end if;
        if operation = 'delete' then
          delete from public.consolidado r where r.id = record_id returning jsonb_build_object('id', r.id) into saved;
        else
          update public.consolidado r set (doc, tipo, em, venc, pgto, val, vei, cancelado) =
            (select doc, tipo, em, venc, pgto, val, vei, cancelado from jsonb_populate_record(null::public.consolidado, change->'data'))
          where r.id = record_id returning to_jsonb(r) into saved;
        end if;
      end if;
    elsif change->>'table' = 'pagamentos_oji' then
      if record_id is null then
        insert into public.pagamentos_oji (doc, data, valor)
        select doc, data, valor from jsonb_populate_record(null::public.pagamentos_oji, change->'data')
        returning to_jsonb(pagamentos_oji) into saved;
      else
        select jsonb_build_object('doc', r.doc, 'data', r.data, 'valor', r.valor)
        into previous from public.pagamentos_oji r where r.id = record_id for update;
        if previous is null or previous is distinct from (change->'before') then
          raise exception 'Conflito de edição' using errcode = '40001';
        end if;
        if operation = 'delete' then
          delete from public.pagamentos_oji r where r.id = record_id returning jsonb_build_object('id', r.id) into saved;
        else
          update public.pagamentos_oji r set (doc, data, valor) =
            (select doc, data, valor from jsonb_populate_record(null::public.pagamentos_oji, change->'data'))
          where r.id = record_id returning to_jsonb(r) into saved;
        end if;
      end if;
    else
      raise exception 'Tabela inválida' using errcode = '22023';
    end if;
    if saved is null then
      raise exception 'Gravação não confirmada';
    end if;
    records := records || jsonb_build_array(saved);
  end loop;
  return records;
end;
$$;
revoke execute on function public.novatrans_sync(jsonb) from public, anon;
grant execute on function public.novatrans_sync(jsonb) to authenticated;

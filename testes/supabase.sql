begin;
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated","app_metadata":{"novatrans_role":"adm"}}',true);
do $$
declare saved jsonb; before_row jsonb; row_id uuid; item jsonb;
begin
  saved:=public.novatrans_sync('[{"table":"consolidado","data":{"doc":2147483000,"tipo":"CTe","em":"2026-12-01","venc":"2027-01-10","pgto":null,"val":123.45,"vei":null,"cancelado":false}},{"table":"pagamentos_oji","data":{"doc":2147483000,"data":"2027-01-10","valor":-123.45}}]');
  assert jsonb_array_length(saved)=2, 'Inserção atômica';
  row_id:=(saved->0->>'id')::uuid;
  before_row:=(saved->0)-'created_at'-'id';
  item:=jsonb_build_object('table','consolidado','id',row_id,'before',before_row,'operation','delete');
  begin
    perform public.novatrans_sync(jsonb_build_array(item, item));
    raise exception 'Conflito deveria reverter o lote';
  exception when serialization_failure then null;
  end;
  assert exists(select 1 from public.consolidado where id=row_id), 'Rollback após conflito';
  saved:=public.novatrans_sync(jsonb_build_array(item));
  assert (saved->0->>'id')::uuid=row_id, 'Confirmação da exclusão';
  assert not exists(select 1 from public.consolidado where id=row_id), 'Exclusão persistida na transação';
  assert exists(select 1 from jsonb_array_elements(public.novatrans_audit_list()) a where a->>'tabela'='consolidado' and a->'anterior'->>'id'=row_id::text), 'Auditoria da exclusão';
end $$;
select set_config('request.jwt.claims','{"sub":"22222222-2222-4222-8222-222222222222","role":"authenticated","app_metadata":{"novatrans_role":"consulta"}}',true);
do $$
begin
  assert exists(select 1 from public.consolidado), 'Consulta pode ler';
  begin
    perform public.novatrans_sync('[]');
    raise exception 'Consulta não deve sincronizar';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.novatrans_audit_list();
    raise exception 'Consulta não deve ver auditoria';
  exception when insufficient_privilege then null;
  end;
end $$;
set local role anon;
select set_config('request.jwt.claims','{"role":"anon"}',true);
do $$
begin
  begin
    assert not exists(select 1 from public.consolidado), 'Anônimo não deve ler';
  exception when insufficient_privilege then null;
  end;
  assert not has_function_privilege('public.novatrans_sync(jsonb)','EXECUTE'), 'Anônimo não pode sincronizar';
  assert not has_function_privilege('public.novatrans_audit_list()','EXECUTE'), 'Anônimo não pode ver auditoria';
end $$;
reset role;
select 'OK: inserção, exclusão, conflito, rollback, auditoria e perfis' as resultado;
rollback;

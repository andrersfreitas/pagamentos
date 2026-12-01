# Novatrans 2.0

A branch `desenvolvimento-v2` usa exclusivamente o Supabase **Novatrans-Testes** (`ctbrbdoryxgvqeyxzjdn`). Não há publicação automática da V2. A página legada e o workflow de keepalive da produção foram retirados apenas desta branch.

## Abrir a versão de testes

No diretório da branch, execute `python -m http.server 8000 --bind 127.0.0.1` e abra `http://127.0.0.1:8000`. Para convite e recuperação, cadastre o endereço exato da interface em **Authentication → URL Configuration** no projeto de testes. A conta precisa estar confirmada e ter o perfil `adm` ou `consulta` em `app_metadata.novatrans_role`.

O perfil de consulta pode ler os módulos e emitir relatórios. O administrador pode importar, editar e excluir registros e abrir o histórico de auditoria. O backup JSON inclui os dados operacionais. A restauração pela interface recupera documentos e pagamentos do ambiente de testes em uma transação, preservando registros que não estão no arquivo. O backup opcional no Google Drive cria arquivos separados com prefixo `novatrans_v2_testes_`.

## Validar

- `node testes/testes.js` verifica vencimento, cancelamento e fechamento financeiro.
- `python testes/navegador.py` verifica a interface no Chromium com respostas de API controladas. Instale o Playwright para Python e o Chromium antes de rodá-lo.
- `testes/supabase.sql` verifica permissões, gravação, conflito, rollback e auditoria no Supabase de testes. As inserções de teste são revertidas ao final.
- A homologação de autenticação deve usar o convite real do administrador de testes, seguido de login, logout e recuperação por e-mail no endereço cadastrado.

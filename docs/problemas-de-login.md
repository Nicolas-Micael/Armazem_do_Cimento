# Problemas de login do administrador

Ferramentas (rodar de dentro da pasta `backend`, sem apagar dados):

```powershell
npm run admin:diagnose                      # só lê: banco usado, usuários, problemas no .env
npm run admin:diagnose -- --test-senha      # também testa uma senha digitada contra o hash salvo
npm run admin:reset -- --usuario admin      # redefine a senha (pede a senha sem mostrá-la)
```

## Causas mais comuns (todas detectadas pelo `admin:diagnose`)

1. **Senha com `#` no `.env` sem aspas.** O dotenv trata `#` como comentário e corta a senha. Use aspas: `SEED_ADMIN_PASSWORD="Senha#Forte1"`. O seed e qualquer script que leia o `.env` recebem a senha cortada, então "resetar pelo .env" repete o erro.
2. **O seed não troca senha.** Se já existe um ADM, o seed não faz nada. Use `admin:reset`.
3. **Variável já definida no terminal.** O dotenv não sobrescreve variáveis que já existem na sessão (PowerShell: `Remove-Item Env:DATABASE_URL`). O backend e o script podem estar usando bancos diferentes.
4. **Outro PostgreSQL na porta 5432.** Um PostgreSQL instalado no Windows pode responder em `localhost:5432` no lugar do contêiner do Docker. O diagnóstico mostra o banco e as contagens de dados reais.
5. **Usuário inativo** ou comando rodado fora da pasta `backend` (o `.env` não é encontrado).

O login converte o usuário para minúsculas e remove espaços; a senha é comparada exatamente como digitada.

# 0011 — Vendedores (etapa H)

Decisões do Nicolas (03/12/2026):
- **Vendedor não é usuário**: é um cadastro (nome, telefone, ativo/inativo), sem login. Não cria perfil novo.
- ADM e Financeiro cadastram, editam e desativam. Vendedor nunca é apagado; desativar o tira das novas saídas.
- **Vendedor obrigatório em saídas novas**; as anteriores ficam "Sem vendedor" (coluna `orders.seller_id` opcional, FK `RESTRICT`).
- Saída pendente troca de vendedor pela edição normal. **Depois de confirmada só o ADM corrige**, em `POST /api/orders/:id/seller`, com controle de versão e auditoria (antes e depois). Não altera valores, status nem pagamentos. Saída cancelada não muda.
- Vendedor inativo não entra em saída nova; a saída já gravada com ele continua mostrando e editável (pendente) com o mesmo vendedor.
- Filtro de vendedor (todos, "sem vendedor" ou um vendedor) na lista de saídas, combinável com período, cliente e os demais filtros, e também no relatório de vendas.
- Nomes de vendedores não se repetem (sem diferenciar maiúsculas).

# 0010 — Relatório de vendas por período (etapa G)

Decisões do Nicolas (03/12/2026): o período usa a **data de registro da saída**; o vendedor entra como filtro na etapa H.

- Rota `GET /api/reports/sales?from=AAAA-MM-DD&to=AAAA-MM-DD` (ADM e Financeiro). Sem parâmetros: do dia 1º do mês até hoje.
- Reaproveita as regras do painel (`totalsFor`): só Confirmado, Em separação, Saiu para entrega e Concluído; Pendente e Cancelado ficam de fora; dias inteiros no horário de Brasília.
- Resposta: sacos vendidos, valor vendido (total das saídas = produtos + frete − descontos) e quantidade de saídas. **Valor vendido não é valor recebido.**
- Tela `/relatorios/vendas` com o mesmo filtro de período do painel (`PeriodFilter`), atualizada a cada mudança de data.
- Testes: status, decimais exatos, limites do fuso, troca de período, datas inválidas, permissões e igualdade com o painel.

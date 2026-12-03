# 0012 — Recebimentos de Pagamentos

Aprovado por Nicolas em 03/12/2026 (opção A).

## O que mudou
- Nova tela **Recebimentos de Pagamentos** (`/financeiro/recebimentos`) no menu Financeiro. **Contas a Receber** e **Contas a Pagar** saíram do menu.
- Reaproveita a tabela `payments` (sem estrutura paralela). `payments.order_id` passou a ser opcional e foi criada `payments.customer_id` (opcional). Pagamentos antigos receberam o cliente da saída (backfill na migration `20261203130000_receipts`).
- API `/api/receipts` (ADM e Financeiro): listar com filtros e totais, detalhar (com eventos de auditoria), registrar e alterar.

## Regras
- Recebimento sem cliente é permitido e aparece como **Cliente não identificado**.
- Depois de registrado, **só cliente e observações** podem ser alterados (com auditoria: `payment.identify_customer` / `payment.update_notes`). Valor, data, meio e conta: estornar com motivo e registrar outro. Nada é apagado.
- Pagamento ligado a uma saída mantém o cliente da saída (não troca). Recebimento estornado não é editável.
- Confirmar, compensar cheque e estornar usam as mesmas regras e funções dos pagamentos das saídas.
- Só **Confirmado** conta como recebido. Pendente e A compensar aparecem em "A confirmar".
- Recebimentos sem cliente identificado **entram nos totais** (e também aparecem em um indicador próprio).
- Recebimento avulso (sem saída) entra em "Recebido" do painel, mas não altera o "A receber" das saídas.

## Pontos em aberto
- **P-I-1:** a tela filtra pela *data do recebimento informada*; o painel usa a *data da confirmação*. Podem diferir no mesmo período. Avisado na tela. Confirmar se deve unificar.
- Leitura adotada da decisão 6 ("independente se foi confirmado ou não"): independe de ter cliente identificado; a regra "só Confirmado = recebido" continua.
- Futuro (não pedido): devolução financeira.

## Atualização — indicar a saída (03/12/2026, pedido do Nicolas)
Ao informar o cliente (no registro ou depois), dá para escolher a saída a que o recebimento se refere.
- A lista (`GET /api/receipts/open-orders?customerId=`) traz só saídas do cliente, confirmadas em diante, com valor disponível.
- Opcional: sem saída, o recebimento fica como entrada avulsa do cliente (ex.: adiantamento).
- Mesmas regras dos pagamentos da saída: saída do mesmo cliente, não pendente/cancelada, valor dentro do disponível (saída travada na transação).
- O vínculo é feito **uma vez**, no mesmo lançamento (sem duplicar valor), com auditoria `payment.link_order`. Para mudar a saída: estornar com motivo e registrar outro.
- Depois de vinculado, o valor passa a contar no pagamento/saldo da saída (se Confirmado, reduz o "a receber"). Isso amplia a decisão "só cliente e observações editáveis": agora também o vínculo com a saída.

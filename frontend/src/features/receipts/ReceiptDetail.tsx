// Detalhe de um recebimento: dados, situação, histórico, vínculo com o cliente e ações.
// Só o cliente e as observações podem ser alterados; confirmar, compensar cheque e estornar usam as
// mesmas regras dos pagamentos das saídas (o backend confere tudo de novo).
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { clearCheck, confirmPayment, reversePayment, type ReceivingAccount } from "../../api/payments";
import { getReceipt, updateReceipt, type Receipt, type ReceiptEvent } from "../../api/receipts";
import { FormErrors } from "../../components/FormErrors";
import { formatDate, formatDateTime, formatMoney } from "../../lib/format";
import { PAYMENT_METHOD_LABELS, PAYMENT_STATUS_LABELS } from "../../lib/labels";
import { availableActions, type PaymentAction } from "../../lib/payments";
import { OrderSelect } from "./OrderSelect";
import { CustomerPicker } from "../orders/CustomerPicker";

interface Props {
  id: string;
  accounts: ReceivingAccount[];
  /** Avisa a lista que algo mudou (totais e linhas). */
  onChanged: (message: string) => void;
  onClose: () => void;
}

const ACTION_LABELS: Record<PaymentAction, string> = { confirm: "Confirmar recebimento", clear: "Compensar cheque", reverse: "Estornar" };

export function ReceiptDetail({ id, accounts, onChanged, onClose }: Props) {
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [events, setEvents] = useState<ReceiptEvent[]>([]);
  const [error, setError] = useState<unknown>(null);
  const [editing, setEditing] = useState(false);
  const [customer, setCustomer] = useState<{ id: string; name: string } | null>(null);
  const [notes, setNotes] = useState("");
  const [orderId, setOrderId] = useState("");
  const [action, setAction] = useState<PaymentAction | null>(null);
  const [accountId, setAccountId] = useState("");
  const [text, setText] = useState("");
  const [working, setWorking] = useState(false);
  const [formError, setFormError] = useState<unknown>(null);

  async function load() {
    try {
      const data = await getReceipt(id);
      setReceipt(data.receipt);
      setEvents(data.events);
      setError(null);
    } catch (err) {
      setError(err);
    }
  }
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  if (error) return <FormErrors error={error} />;
  if (!receipt) return <p className="page-message">Carregando recebimento…</p>;

  const canEdit = receipt.status !== "REVERSED";
  const customerLocked = receipt.orderId !== null; // pagamento de uma saída: o cliente é o da saída
  const banks = accounts.filter((account) => account.kind === "BANK");

  function startEdit() {
    setCustomer(receipt!.customerId ? { id: receipt!.customerId, name: receipt!.customerName ?? "" } : null);
    setNotes(receipt!.notes ?? "");
    setOrderId("");
    setFormError(null);
    setEditing(true);
  }

  async function saveEdit() {
    if (!receipt) return;
    setWorking(true);
    setFormError(null);
    try {
      const body: { customerId?: string | null; orderId?: string; notes?: string | null } = { notes: notes.trim() || null };
      if (!customerLocked) body.customerId = customer?.id ?? null;
      if (!receipt.orderId && orderId) body.orderId = orderId;
      await updateReceipt(receipt.id, body);
      setEditing(false);
      await load();
      onChanged(
        orderId && !receipt.orderId
          ? "Recebimento vinculado à saída. O valor não mudou."
          : customer && !receipt.customerId
            ? "Cliente identificado. O valor do recebimento não mudou."
            : "Recebimento atualizado.",
      );
    } catch (err) {
      setFormError(err);
    } finally {
      setWorking(false);
    }
  }

  async function runAction() {
    if (!receipt || !action) return;
    setWorking(true);
    setFormError(null);
    try {
      if (action === "confirm") await confirmPayment(receipt.id, { note: text.trim() || undefined });
      if (action === "clear") await clearCheck(receipt.id, { accountId, note: text.trim() || undefined });
      if (action === "reverse") await reversePayment(receipt.id, { reason: text });
      setAction(null);
      await load();
      onChanged(action === "confirm" ? "Recebimento confirmado." : action === "clear" ? "Cheque compensado." : "Recebimento estornado.");
    } catch (err) {
      setFormError(err);
    } finally {
      setWorking(false);
    }
  }

  return (
    <section className="card receipt-detail" aria-label="Detalhes do recebimento">
      <div className="card-head">
        <h2>
          Recebimento de {formatMoney(receipt.amount)} <span className="muted small">· {PAYMENT_STATUS_LABELS[receipt.status]}</span>
        </h2>
        <button type="button" className="button-secondary" onClick={onClose}>
          Fechar
        </button>
      </div>

      <dl className="review-list">
        <dt>Cliente</dt>
        <dd>
          {receipt.customerName ?? <span className="badge badge-pending">Cliente não identificado</span>}
          {canEdit && !customerLocked && !editing && (
            <>
              {" "}
              <button type="button" className="button-link" onClick={startEdit}>
                {receipt.customerId ? "Trocar cliente" : "Identificar cliente"}
              </button>
            </>
          )}
        </dd>
        <dt>Data do recebimento</dt>
        <dd>{formatDate(receipt.receivedAt)}</dd>
        <dt>Meio</dt>
        <dd>{PAYMENT_METHOD_LABELS[receipt.method]}</dd>
        <dt>Conta de destino</dt>
        <dd>{receipt.account.name}</dd>
        {receipt.check && (
          <>
            <dt>Cheque</dt>
            <dd>
              nº {receipt.check.number} · {receipt.check.bank} · compensação prevista {formatDate(receipt.check.expectedClearingDate)}
            </dd>
          </>
        )}
        <dt>Saída</dt>
        <dd>
          {receipt.orderId ? <Link to={`/pedidos/${receipt.orderId}`}>{receipt.orderCode}</Link> : "Sem saída (recebimento avulso)"}
          {canEdit && !receipt.orderId && receipt.customerId && !editing && (
            <>
              {" "}
              <button type="button" className="button-link" onClick={startEdit}>
                Vincular a uma saída
              </button>
            </>
          )}
        </dd>
        <dt>Observações</dt>
        <dd>
          {receipt.notes ?? "—"}
          {canEdit && !editing && (
            <>
              {" "}
              <button type="button" className="button-link" onClick={startEdit}>
                Editar
              </button>
            </>
          )}
        </dd>
        <dt>Registrado por</dt>
        <dd>
          {receipt.createdBy} em {formatDateTime(receipt.createdAt)}
        </dd>
      </dl>

      {editing && (
        <div className="confirm-panel card">
          <h3>Alterar cliente, saída e observações</h3>
          <p className="muted small">
            O valor, a data, o meio e a conta não mudam aqui. Para corrigir esses dados, estorne o recebimento (com motivo) e registre outro.
          </p>
          {!customerLocked && (
            <div>
              <span className="muted small">Cliente</span>
              <CustomerPicker selected={customer} onSelect={(picked) => setCustomer({ id: picked.id, name: picked.name })} onClear={() => setCustomer(null)} />
            </div>
          )}
          {!receipt.orderId && <OrderSelect customerId={customerLocked ? null : (customer?.id ?? null)} value={orderId} onChange={setOrderId} />}
          {receipt.orderId && <p className="muted small">Já vinculado à saída {receipt.orderCode}. Para mudar, estorne e registre outro recebimento.</p>}
          <label>
            Observações
            <input value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} />
          </label>
          <FormErrors error={formError} />
          <div className="form-actions">
            <button type="button" className="button-primary" onClick={() => void saveEdit()} disabled={working}>
              {working ? "Salvando…" : "Salvar"}
            </button>
            <button type="button" className="button-secondary" onClick={() => setEditing(false)} disabled={working}>
              Cancelar
            </button>
          </div>
        </div>
      )}

      <div className="form-actions">
        {availableActions(receipt).map((kind) => (
          <button key={kind} type="button" className={kind === "reverse" ? "button-secondary" : "button-primary"} onClick={() => { setAction(kind); setText(""); setAccountId(""); setFormError(null); }}>
            {ACTION_LABELS[kind]}
          </button>
        ))}
      </div>

      {action && (
        <div className="confirm-panel card">
          <h3>{ACTION_LABELS[action]}</h3>
          {action === "clear" && (
            <label>
              Conta onde o cheque foi depositado
              <select value={accountId} onChange={(e) => setAccountId(e.target.value)} aria-label="Conta de destino do cheque">
                <option value="">Escolha…</option>
                {banks.map((account) => (
                  <option key={account.id} value={account.id}>
                    {account.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label>
            {action === "reverse" ? "Motivo do estorno (obrigatório)" : "Observação (opcional)"}
            <input value={text} onChange={(e) => setText(e.target.value)} maxLength={500} />
          </label>
          {action === "reverse" && <p className="muted small">O lançamento não é apagado: fica como Estornado, com motivo, usuário e data.</p>}
          <FormErrors error={formError} />
          <div className="form-actions">
            <button type="button" className="button-primary" onClick={() => void runAction()} disabled={working || (action === "reverse" && text.trim().length < 3) || (action === "clear" && !accountId)}>
              {working ? "Salvando…" : "Confirmar"}
            </button>
            <button type="button" className="button-secondary" onClick={() => setAction(null)} disabled={working}>
              Voltar
            </button>
          </div>
        </div>
      )}

      <h3>Histórico</h3>
      <ul className="history-list">
        {events.map((event) => (
          <li key={event.at + event.action}>
            <strong>{event.title}</strong> · {formatDateTime(event.at)} · {event.userName}
            {event.changes.map((change) => (
              <div key={change.field} className="small">
                {change.label}: <span className="muted">{change.before ?? "—"}</span> → {change.after ?? "—"}
              </div>
            ))}
          </li>
        ))}
        {receipt.history
          .filter((entry) => entry.fromStatus !== null)
          .map((entry) => (
            <li key={entry.changedAt + entry.toStatus}>
              <strong>
                {PAYMENT_STATUS_LABELS[entry.fromStatus!]} → {PAYMENT_STATUS_LABELS[entry.toStatus]}
              </strong>{" "}
              · {formatDateTime(entry.changedAt)} · {entry.changedBy}
              {entry.toAccount && <span className="small"> · conta: {entry.fromAccount} → {entry.toAccount}</span>}
              {entry.reason && <div className="small">Motivo/observação: {entry.reason}</div>}
            </li>
          ))}
      </ul>
    </section>
  );
}

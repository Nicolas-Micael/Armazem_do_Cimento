// Recebimentos de Pagamentos: todas as entradas financeiras, com ou sem saída e com ou sem cliente identificado.
// Os filtros e os totais são calculados no backend sobre o filtro inteiro (não só a página).
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router";
import { listCustomers } from "../../api/customers";
import { listReceivingAccounts, type PaymentMethod, type PaymentStatus, type ReceivingAccount } from "../../api/payments";
import { listReceipts, type Receipt, type ReceiptTotals } from "../../api/receipts";
import type { Customer, Page } from "../../api/types";
import { FormErrors } from "../../components/FormErrors";
import { Pagination } from "../../components/Pagination";
import { formatDate, formatInteger, formatMoney } from "../../lib/format";
import { PAYMENT_METHOD_LABELS, PAYMENT_STATUS_LABELS } from "../../lib/labels";
import { ReceiptDetail } from "./ReceiptDetail";
import { ReceiptForm } from "./ReceiptForm";

interface Filters {
  from: string;
  to: string;
  customerId: string;
  unidentified: "" | "true" | "false";
  method: PaymentMethod | "all";
  accountId: string;
  status: PaymentStatus | "all";
}

const NO_FILTERS: Filters = { from: "", to: "", customerId: "", unidentified: "", method: "all", accountId: "", status: "all" };

export function ReceiptsPage() {
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [page, setPage] = useState(1);
  const [data, setData] = useState<(Page & { receipts: Receipt[]; totals: ReceiptTotals }) | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [accounts, setAccounts] = useState<ReceivingAccount[]>([]);
  const [creating, setCreating] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    listCustomers({ status: "all" }).then(({ customers }) => setCustomers(customers)).catch(() => undefined);
    listReceivingAccounts().then(({ accounts }) => setAccounts(accounts)).catch(() => undefined);
  }, []);

  useEffect(() => {
    // Datas invertidas (em edição): não consulta; o backend também recusa.
    if (filters.from && filters.to && filters.from > filters.to) return;
    let cancelled = false;
    setError(null);
    listReceipts({ ...filters, page })
      .then((result) => !cancelled && setData(result))
      .catch((err: unknown) => !cancelled && setError(err));
    return () => {
      cancelled = true;
    };
  }, [filters, page, reloadKey]);

  const change = useCallback((changes: Partial<Filters>) => {
    setFilters((current) => ({ ...current, ...changes }));
    setPage(1);
  }, []);

  const filtered = JSON.stringify(filters) !== JSON.stringify(NO_FILTERS);
  const invalidRange = Boolean(filters.from && filters.to && filters.from > filters.to);

  return (
    <>
      <div className="page-title">
        <h1>Recebimentos de Pagamentos</h1>
        {!creating && (
          <button type="button" className="button-primary" onClick={() => setCreating(true)}>
            Novo recebimento
          </button>
        )}
      </div>

      {notice && <div className="alert alert-success">{notice}</div>}
      {creating && (
        <ReceiptForm
          accounts={accounts}
          onSaved={() => {
            setCreating(false);
            setNotice("Recebimento registrado.");
            setReloadKey((key) => key + 1);
          }}
          onCancel={() => setCreating(false)}
        />
      )}

      <section className="card filters" aria-label="Filtros">
        <div className="filters-grid">
          <label>
            De
            <input type="date" value={filters.from} onChange={(e) => change({ from: e.target.value })} />
          </label>
          <label>
            Até
            <input type="date" value={filters.to} onChange={(e) => change({ to: e.target.value })} />
          </label>
          <label>
            Cliente
            <select value={filters.customerId} onChange={(e) => change({ customerId: e.target.value })}>
              <option value="">Todos</option>
              {customers.map((customer) => (
                <option key={customer.id} value={customer.id}>
                  {customer.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Identificação do cliente
            <select value={filters.unidentified} onChange={(e) => change({ unidentified: e.target.value as Filters["unidentified"] })}>
              <option value="">Todos</option>
              <option value="true">Cliente não identificado</option>
              <option value="false">Cliente identificado</option>
            </select>
          </label>
          <label>
            Meio de pagamento
            <select value={filters.method} onChange={(e) => change({ method: e.target.value as Filters["method"] })}>
              <option value="all">Todos</option>
              {(Object.keys(PAYMENT_METHOD_LABELS) as PaymentMethod[]).map((value) => (
                <option key={value} value={value}>
                  {PAYMENT_METHOD_LABELS[value]}
                </option>
              ))}
            </select>
          </label>
          <label>
            Conta de destino
            <select value={filters.accountId} onChange={(e) => change({ accountId: e.target.value })}>
              <option value="">Todas</option>
              {accounts.map((account) => (
                <option key={account.id} value={account.id}>
                  {account.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Situação
            <select value={filters.status} onChange={(e) => change({ status: e.target.value as Filters["status"] })}>
              <option value="all">Todas</option>
              {(Object.keys(PAYMENT_STATUS_LABELS) as PaymentStatus[]).map((value) => (
                <option key={value} value={value}>
                  {PAYMENT_STATUS_LABELS[value]}
                </option>
              ))}
            </select>
          </label>
        </div>
        {filtered && (
          <div className="form-actions">
            <button type="button" className="button-link" onClick={() => { setFilters(NO_FILTERS); setPage(1); }}>
              Limpar filtros
            </button>
          </div>
        )}
      </section>
      {invalidRange && <p className="alert alert-error">A data inicial não pode ser depois da data final.</p>}

      <FormErrors error={error} />

      {data && (
        <>
          <section className="kpi-grid" aria-label="Totais do filtro">
            <div className="kpi">
              <span className="kpi-label">Total recebido</span>
              <strong className="kpi-value">{formatMoney(data.totals.received.total)}</strong>
              <span className="kpi-variation">{formatInteger(data.totals.received.count)} confirmado(s)</span>
            </div>
            <div className="kpi">
              <span className="kpi-label">A confirmar</span>
              <strong className="kpi-value">{formatMoney(data.totals.toConfirm.total)}</strong>
              <span className="kpi-variation">{formatInteger(data.totals.toConfirm.count)} pendente(s) ou a compensar</span>
            </div>
            <div className="kpi kpi-pending">
              <span className="kpi-label">Sem cliente identificado</span>
              <strong className="kpi-value">{formatMoney(data.totals.unidentified.total)}</strong>
              <span className="kpi-variation">{formatInteger(data.totals.unidentified.count)} recebimento(s), já somados acima</span>
            </div>
            <div className="kpi">
              <span className="kpi-label">Estornados</span>
              <strong className="kpi-value">{formatMoney(data.totals.reversed.total)}</strong>
              <span className="kpi-variation">{formatInteger(data.totals.reversed.count)} (não entram nos totais)</span>
            </div>
          </section>
          <p className="muted small kpi-note">
            Só recebimentos <strong>Confirmados</strong> contam como recebido; Pendentes e A compensar aparecem em “A confirmar”. O período usa a data do
            recebimento informada. O painel usa a data da confirmação.
          </p>
        </>
      )}

      {openId && (
        <ReceiptDetail
          key={openId}
          id={openId}
          accounts={accounts}
          onClose={() => setOpenId(null)}
          onChanged={(message) => {
            setNotice(message);
            setReloadKey((key) => key + 1);
          }}
        />
      )}

      {!data && !error && <p className="page-message">Carregando recebimentos…</p>}
      {data && data.receipts.length === 0 && (
        <p className="page-message">{filtered ? "Nenhum recebimento encontrado com estes filtros." : "Nenhum recebimento registrado ainda."}</p>
      )}
      {data && data.receipts.length > 0 && (
        <>
          <div className="table-wrapper">
            <table>
              <thead>
                <tr>
                  <th>Data</th>
                  <th>Cliente</th>
                  <th>Meio</th>
                  <th>Conta de destino</th>
                  <th className="numeric">Valor</th>
                  <th>Situação</th>
                  <th>Saída</th>
                  <th>Ações</th>
                </tr>
              </thead>
              <tbody>
                {data.receipts.map((receipt) => (
                  <tr key={receipt.id} className={receipt.status === "REVERSED" ? "row-inactive" : undefined}>
                    <td>{formatDate(receipt.receivedAt)}</td>
                    <td>{receipt.customerName ?? <span className="badge badge-pending">Cliente não identificado</span>}</td>
                    <td>{PAYMENT_METHOD_LABELS[receipt.method]}</td>
                    <td>{receipt.account.name}</td>
                    <td className="numeric">{formatMoney(receipt.amount)}</td>
                    <td>{PAYMENT_STATUS_LABELS[receipt.status]}</td>
                    <td>{receipt.orderId ? <Link to={`/pedidos/${receipt.orderId}`}>{receipt.orderCode}</Link> : "—"}</td>
                    <td className="row-actions">
                      <button type="button" className="button-link" onClick={() => setOpenId(receipt.id)}>
                        Detalhes
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination page={data.page} pageSize={data.pageSize} total={data.total} onChange={setPage} />
        </>
      )}
    </>
  );
}

// Escolha da saída a que um recebimento se refere. Mostra só as saídas do cliente que ainda aceitam recebimento.
// É opcional: sem saída, o recebimento fica como entrada avulsa do cliente (ex.: adiantamento).
import { useEffect, useState } from "react";
import { listOpenOrders, type OpenOrder } from "../../api/receipts";
import { formatDate, formatMoney } from "../../lib/format";

interface Props {
  customerId: string | null;
  value: string;
  onChange: (orderId: string) => void;
}

export function OrderSelect({ customerId, value, onChange }: Props) {
  const [orders, setOrders] = useState<OpenOrder[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    onChange("");
    setFailed(false);
    if (!customerId) {
      setOrders(null);
      return;
    }
    let cancelled = false;
    setOrders(null);
    listOpenOrders(customerId)
      .then(({ orders }) => !cancelled && setOrders(orders))
      .catch(() => !cancelled && setFailed(true));
    return () => {
      cancelled = true;
    };
    // onChange vem de setState do pai: só reage à troca de cliente.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customerId]);

  if (!customerId) return <p className="muted small">Escolha o cliente para indicar a qual saída o recebimento se refere.</p>;
  if (failed) return <p className="text-error">Não foi possível carregar as saídas deste cliente.</p>;
  if (!orders) return <p className="muted small">Carregando saídas do cliente…</p>;
  return (
    <label>
      Saída a que se refere (opcional)
      <select value={value} onChange={(e) => onChange(e.target.value)} aria-label="Saída a que o recebimento se refere">
        <option value="">Nenhuma (entrada avulsa)</option>
        {orders.map((order) => (
          <option key={order.id} value={order.id}>
            {order.code} · {formatDate(order.createdAt.slice(0, 10))} · total {formatMoney(order.total)} · disponível {formatMoney(order.available)}
          </option>
        ))}
      </select>
      {orders.length === 0 && <span className="muted small">Este cliente não tem saída confirmada com valor a receber.</span>}
    </label>
  );
}

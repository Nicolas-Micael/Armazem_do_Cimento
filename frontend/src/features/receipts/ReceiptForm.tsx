// Novo recebimento: valor, data, meio, conta, cliente (opcional) e observações.
// Se o cliente ainda não é conhecido, deixe em branco: o recebimento fica "não identificado" e dá para vincular depois.
import { useState } from "react";
import { createReceipt } from "../../api/receipts";
import type { ReceivingAccount } from "../../api/payments";
import { CustomerPicker } from "../orders/CustomerPicker";
import { OrderSelect } from "./OrderSelect";
import { PaymentForm } from "../payments/PaymentForm";

interface Props {
  accounts: ReceivingAccount[];
  onSaved: () => void;
  onCancel: () => void;
}

export function ReceiptForm({ accounts, onSaved, onCancel }: Props) {
  const [customer, setCustomer] = useState<{ id: string; name: string } | null>(null);
  const [orderId, setOrderId] = useState("");
  return (
    <PaymentForm
      title="Novo recebimento"
      submitLabel="Registrar recebimento"
      accounts={accounts}
      submit={(data) => createReceipt({ ...data, customerId: customer?.id ?? null, orderId: orderId || null })}
      extra={
        <div className="span-2">
          <span className="muted small">Cliente (opcional)</span>
          <CustomerPicker selected={customer} onSelect={(picked) => setCustomer({ id: picked.id, name: picked.name })} onClear={() => setCustomer(null)} />
          {!customer && <p className="muted small">Sem cliente, o recebimento fica como “Cliente não identificado” e você pode vincular depois.</p>}
          <OrderSelect customerId={customer?.id ?? null} value={orderId} onChange={setOrderId} />
        </div>
      }
      onSaved={onSaved}
      onCancel={onCancel}
    />
  );
}

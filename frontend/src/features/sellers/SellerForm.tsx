// Formulário de vendedor (cadastro e edição). Vendedor não faz login: é só um cadastro.
import { useState, type FormEvent } from "react";
import { createSeller, updateSeller, type Seller } from "../../api/sellers";
import { FormErrors } from "../../components/FormErrors";
import { formatPhone } from "../../lib/format";

interface Props {
  seller?: Seller;
  onSaved: (seller: Seller) => void;
  onCancel: () => void;
}

export function SellerForm({ seller, onSaved, onCancel }: Props) {
  const [name, setName] = useState(seller?.name ?? "");
  const [phone, setPhone] = useState(formatPhone(seller?.phone ?? null));
  const [error, setError] = useState<unknown>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const result = seller ? await updateSeller(seller.id, { name, phone }) : await createSeller({ name, phone });
      onSaved(result.seller);
    } catch (err) {
      setError(err);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form className="card form-grid form-wide" onSubmit={handleSubmit}>
      <h2>{seller ? `Editar ${seller.name}` : "Novo vendedor"}</h2>
      <FormErrors error={error} />
      <label className="span-2">
        Nome
        <input value={name} onChange={(e) => setName(e.target.value)} required maxLength={100} />
      </label>
      <label>
        Telefone <span className="muted small">(opcional)</span>
        <input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" placeholder="(11) 98765-4321" />
      </label>
      <div className="form-actions span-2">
        <button type="submit" className="button-primary" disabled={submitting}>
          {submitting ? "Salvando…" : "Salvar"}
        </button>
        <button type="button" className="button-secondary" onClick={onCancel}>
          Cancelar
        </button>
      </div>
    </form>
  );
}

// Filtro "Vendedor" (lista de saídas e relatório de vendas): Todos, Sem vendedor ou um vendedor.
// Carrega a lista sozinho, incluindo inativos (o histórico continua consultável).
import { useEffect, useState } from "react";
import { listSellers, type Seller } from "../api/sellers";

interface Props {
  /** "" = todos, "none" = sem vendedor, ou o id do vendedor. */
  value: string;
  onChange: (value: string) => void;
}

export function SellerFilter({ value, onChange }: Props) {
  const [sellers, setSellers] = useState<Seller[]>([]);
  useEffect(() => {
    listSellers({ status: "all", pageSize: 100 })
      .then(({ sellers }) => setSellers(sellers))
      .catch(() => undefined);
  }, []);

  return (
    <label className="inline-label">
      Vendedor
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">Todos</option>
        <option value="none">Sem vendedor</option>
        {sellers.map((seller) => (
          <option key={seller.id} value={seller.id}>
            {seller.name}
            {seller.active ? "" : " (inativo)"}
          </option>
        ))}
      </select>
    </label>
  );
}

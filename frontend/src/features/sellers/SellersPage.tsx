// Tela de vendedores: busca, lista, cadastro, edição e desativação (ADM e Financeiro).
// Vendedor nunca é apagado: desativar o tira das novas saídas e mantém o histórico.
import { useCallback, useState } from "react";
import type { ListParams } from "../../api/listParams";
import { listSellers, updateSeller, type Seller } from "../../api/sellers";
import { FormErrors } from "../../components/FormErrors";
import { ListToolbar } from "../../components/ListToolbar";
import { Pagination } from "../../components/Pagination";
import { formatPhone } from "../../lib/format";
import { useAuth } from "../auth/AuthContext";
import { useList } from "../useList";
import { SellerForm } from "./SellerForm";

type Panel = { kind: "none" } | { kind: "create" } | { kind: "edit"; seller: Seller };

export function SellersPage() {
  const { user } = useAuth();
  // Só muda o que aparece; o backend é quem bloqueia de verdade.
  const canManage = user?.role === "ADMIN" || user?.role === "FINANCEIRO";

  const fetchPage = useCallback((params: ListParams) => listSellers(params).then(({ sellers, ...page }) => ({ ...page, items: sellers })), []);
  const list = useList<Seller>(fetchPage);
  const [panel, setPanel] = useState<Panel>({ kind: "none" });
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<unknown>(null);

  async function toggleActive(seller: Seller) {
    const action = seller.active ? "desativar" : "reativar";
    if (!window.confirm(`Deseja ${action} o vendedor ${seller.name}? As saídas já registradas continuam ligadas a ele.`)) return;
    setActionError(null);
    try {
      const { seller: updated } = await updateSeller(seller.id, { active: !seller.active });
      setNotice(`Vendedor ${updated.name} ${updated.active ? "reativado" : "desativado"}.`);
      list.reload();
    } catch (err) {
      setActionError(err);
    }
  }

  return (
    <>
      <div className="page-title">
        <h1>Vendedores</h1>
        {canManage && panel.kind === "none" && (
          <button type="button" className="button-primary" onClick={() => setPanel({ kind: "create" })}>
            Novo vendedor
          </button>
        )}
      </div>

      {notice && <div className="alert alert-success">{notice}</div>}
      <FormErrors error={actionError} />

      {panel.kind !== "none" && (
        <SellerForm
          key={panel.kind === "edit" ? panel.seller.id : "new"}
          seller={panel.kind === "edit" ? panel.seller : undefined}
          onSaved={(saved) => {
            setNotice(`Vendedor ${saved.name} salvo.`);
            setPanel({ kind: "none" });
            list.reload();
          }}
          onCancel={() => setPanel({ kind: "none" })}
        />
      )}

      <ListToolbar placeholder="Buscar por nome ou telefone" status={list.status} onSearch={list.setSearch} onStatusChange={list.setStatus} />

      <FormErrors error={list.error} />
      {!list.data && !list.error && <p className="page-message">Carregando vendedores…</p>}
      {list.data && list.data.items.length === 0 && <p className="page-message">Nenhum vendedor encontrado.</p>}
      {list.data && list.data.items.length > 0 && (
        <>
          <div className="table-wrapper">
            <table>
              <thead>
                <tr>
                  <th>Nome</th>
                  <th>Telefone</th>
                  <th>Situação</th>
                  {canManage && <th>Ações</th>}
                </tr>
              </thead>
              <tbody>
                {list.data.items.map((seller) => (
                  <tr key={seller.id} className={seller.active ? undefined : "row-inactive"}>
                    <td>{seller.name}</td>
                    <td>{formatPhone(seller.phone) || "—"}</td>
                    <td>{seller.active ? "Ativo" : "Inativo"}</td>
                    {canManage && (
                      <td>
                        <div className="actions">
                          <button type="button" className="button-link" onClick={() => setPanel({ kind: "edit", seller })}>
                            Editar
                          </button>
                          <button type="button" className="button-link" onClick={() => void toggleActive(seller)}>
                            {seller.active ? "Desativar" : "Reativar"}
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination {...list.data} onChange={list.setPage} />
        </>
      )}
    </>
  );
}

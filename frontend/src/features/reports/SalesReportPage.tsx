// Relatório de vendas por período: sacos vendidos e valor vendido, direto do banco.
import { useEffect, useState } from "react";
import { Link } from "react-router";
import type { Period } from "../../api/dashboard";
import { getSalesReport, type SalesReport } from "../../api/reports";
import { FormErrors } from "../../components/FormErrors";
import { PeriodFilter } from "../../components/PeriodFilter";
import { SellerFilter } from "../../components/SellerFilter";
import { formatDate, formatInteger, formatMoney } from "../../lib/format";
import { presetPeriod, type PresetId } from "../../lib/period";

export function SalesReportPage() {
  const [preset, setPreset] = useState<PresetId>("this-month");
  const [period, setPeriod] = useState<Period>(() => presetPeriod("this-month"));
  const [sellerId, setSellerId] = useState("");
  const [data, setData] = useState<SalesReport | null>(null);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    // Datas incompletas ou invertidas (período personalizado em edição): não consulta.
    if (!period.from || !period.to || period.from > period.to) return;
    let cancelled = false;
    setError(null);
    getSalesReport(period, sellerId)
      .then((result) => !cancelled && setData(result))
      .catch((err: unknown) => !cancelled && setError(err));
    return () => {
      cancelled = true;
    };
  }, [period, sellerId]);

  return (
    <>
      <div className="page-title">
        <div>
          <h1>Relatório de vendas</h1>
          <p className="muted small">
            Saídas confirmadas, em separação, em entrega e concluídas, registradas de {formatDate(period.from)} a {formatDate(period.to)}.
          </p>
        </div>
      </div>

      <PeriodFilter
        preset={preset}
        period={period}
        onChange={(nextPreset, nextPeriod) => {
          setPreset(nextPreset);
          setPeriod(nextPeriod);
        }}
      />

      <div className="toolbar period-bar">
        <SellerFilter value={sellerId} onChange={setSellerId} />
      </div>

      <FormErrors error={error} />
      {!data && !error && <p className="page-message">Carregando relatório…</p>}

      {data && (
        <>
          <section className="kpi-grid" aria-label="Vendas do período">
            <div className="kpi">
              <span className="kpi-label">Sacos vendidos</span>
              <strong className="kpi-value">{formatInteger(data.bagsSold)}</strong>
            </div>
            <div className="kpi">
              <span className="kpi-label">Valor vendido</span>
              <strong className="kpi-value">{formatMoney(data.salesTotal)}</strong>
              <span className="muted small">Produtos + frete − descontos</span>
            </div>
            <div className="kpi">
              <span className="kpi-label">Saídas</span>
              <strong className="kpi-value">{formatInteger(data.ordersCount)}</strong>
            </div>
          </section>
          <p className="muted small kpi-note">
            Pendentes (rascunhos) e canceladas não entram. Valor vendido não é valor recebido: veja o recebimento no painel.{" "}
            <Link to="/pedidos">Ver saídas</Link>
          </p>
        </>
      )}
    </>
  );
}

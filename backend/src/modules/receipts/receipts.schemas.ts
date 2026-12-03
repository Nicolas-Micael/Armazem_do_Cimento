// Formato dos dados aceitos nas rotas de Recebimentos de Pagamentos (/api/receipts).
import { z } from "zod";
import { optionalText } from "../../lib/schemas.js";
import { PAYMENT_METHODS, createPaymentSchema } from "../payments/payments.schemas.js";

const optionalDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, { error: "Use a data no formato AAAA-MM-DD." })
  .refine((value) => !Number.isNaN(new Date(`${value}T00:00:00Z`).getTime()), { error: "Data inválida." })
  .optional();

const customerIdSchema = z.string({ error: "Cliente inválido." }).trim().min(1, { error: "Cliente inválido." });

/** Novo recebimento: os mesmos campos de um pagamento + cliente opcional (sem saída). */
export const createReceiptSchema = createPaymentSchema.and(z.object({ customerId: customerIdSchema.nullable().optional() }));

/**
 * Correção depois do registro: SÓ cliente e observações (decisão de 03/12/2026).
 * Valor, data, meio e conta se corrigem por estorno com motivo + novo lançamento.
 */
export const updateReceiptSchema = z
  .strictObject(
    { customerId: customerIdSchema.nullable().optional(), notes: optionalText(500, "Observações") },
    { error: "Só o cliente e as observações podem ser alterados. Para corrigir valor, data, meio ou conta, estorne e registre de novo." },
  )
  .refine((value) => value.customerId !== undefined || value.notes !== undefined, { error: "Informe o cliente ou as observações." });

/** Filtros da lista (?from=&to=&customerId=&unidentified=true&method=&accountId=&status=). Período pela data do recebimento. */
export const receiptListQuerySchema = z
  .object({
    from: optionalDate,
    to: optionalDate,
    customerId: z.string().trim().min(1).optional(),
    /** "true" = só recebimentos sem cliente identificado. */
    unidentified: z.enum(["true", "false"]).optional(),
    method: z.enum([...PAYMENT_METHODS, "all"]).default("all"),
    accountId: z.string().trim().min(1).optional(),
    status: z.enum(["PENDING", "TO_CLEAR", "CONFIRMED", "REVERSED", "all"]).default("all"),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(50),
  })
  .refine((query) => !query.from || !query.to || query.from <= query.to, {
    error: "A data inicial não pode ser depois da data final.",
    path: ["from"],
  });

export type CreateReceiptInput = z.infer<typeof createReceiptSchema>;
export type UpdateReceiptInput = z.infer<typeof updateReceiptSchema>;
export type ReceiptListQuery = z.infer<typeof receiptListQuerySchema>;

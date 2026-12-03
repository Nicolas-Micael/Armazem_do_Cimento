// Formato dos dados aceitos nas rotas de vendedores.
import { z } from "zod";
import { onlyDigits } from "../../lib/document.js";

const nameSchema = z
  .string({ error: "Informe o nome do vendedor." })
  .trim()
  .min(2, { error: "O nome precisa ter pelo menos 2 caracteres." })
  .max(100, { error: "O nome pode ter no máximo 100 caracteres." });

// undefined (não enviado) é mantido; "" ou null apagam o telefone.
const phoneSchema = z
  .string({ error: "Telefone inválido." })
  .nullable()
  .optional()
  .transform((value) => (value === undefined ? undefined : value ? onlyDigits(value) : null))
  .refine((value) => value == null || (value.length >= 10 && value.length <= 11), {
    error: "Telefone deve ter DDD + número (10 ou 11 dígitos).",
  });

export const createSellerSchema = z.object({ name: nameSchema, phone: phoneSchema });

/** Edição parcial: só os campos enviados mudam. `active: false` desativa (nunca apagamos). */
export const updateSellerSchema = z
  .object({ name: nameSchema.optional(), phone: phoneSchema, active: z.boolean({ error: "Situação inválida." }).optional() })
  .refine((value) => Object.values(value).some((field) => field !== undefined), { error: "Informe o que deve ser alterado." });

export type CreateSellerInput = z.infer<typeof createSellerSchema>;
export type UpdateSellerInput = z.infer<typeof updateSellerSchema>;

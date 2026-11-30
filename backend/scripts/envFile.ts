// Lê um texto no formato .env com as mesmas regras do dotenv (usado para comparar com o que o Node carregou).
import { parse } from "dotenv";

export function dotenvParseSafe(raw: string): Record<string, string> {
  return parse(raw);
}

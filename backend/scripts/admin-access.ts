// Ferramenta de acesso do administrador: diagnosticar e redefinir a senha.
//
//   npm run admin:diagnose                       -> só LÊ; mostra banco, usuários e problemas no .env
//   npm run admin:diagnose -- --test-senha       -> também testa uma senha digitada contra o hash salvo
//   npm run admin:reset -- --usuario admin       -> redefine a senha (pede a senha, sem mostrar na tela)
//
// Regras: nunca apaga nada, nunca mostra senhas nem hashes, nunca grava senha no código.
// A redefinição só altera a senha do usuário informado (que precisa existir e ser ADM),
// exige troca no próximo acesso, encerra as sessões abertas dele e registra na auditoria.
import "dotenv/config";
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { createInterface } from "node:readline";
import { dotenvParseSafe } from "./envFile.js";
import { prisma } from "../src/lib/prisma.js";
import { hashPassword, verifyPassword } from "../src/lib/password.js";
import { passwordSchema, usernameSchema } from "../src/modules/users/users.schemas.js";

const args = process.argv.slice(2);
const command = args[0];
const flag = (name: string) => args.includes(name);
const option = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

/** Lê uma linha do teclado sem mostrar o que é digitado. */
function askHidden(question: string): Promise<string> {
  return new Promise((resolveAnswer) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    const writer = rl as unknown as { _writeToOutput: (text: string) => void };
    let muted = false;
    const original = writer._writeToOutput.bind(rl);
    writer._writeToOutput = (text) => (muted ? undefined : original(text));
    rl.question(question, (answer) => {
      rl.close();
      process.stdout.write("\n");
      resolveAnswer(answer);
    });
    muted = true;
  });
}

function describeDatabaseUrl(url: string) {
  try {
    const u = new URL(url);
    return `${u.hostname}:${u.port || "5432"} / banco "${u.pathname.slice(1)}" / usuário "${decodeURIComponent(u.username)}"`;
  } catch {
    return "(DATABASE_URL não é uma URL válida)";
  }
}

/** Confere o .env contra o que o Node realmente enxergou. Nunca imprime valores de senha. */
function checkEnvFile(): string[] {
  const problems: string[] = [];
  const path = resolve(process.cwd(), ".env");
  if (!existsSync(path)) {
    problems.push(`Não existe .env em ${process.cwd()}. Rode os comandos de dentro da pasta backend.`);
    return problems;
  }
  const raw = readFileSync(path, "utf8");
  const parsed = dotenvParseSafe(raw);
  console.log(`Arquivo .env lido: ${path}`);

  for (const key of ["DATABASE_URL", "SEED_ADMIN_USERNAME", "SEED_ADMIN_PASSWORD"]) {
    const fromFile = parsed[key];
    const fromProcess = process.env[key];
    if (fromFile !== undefined && fromProcess !== fromFile) {
      problems.push(
        `${key}: a variável JÁ existia no terminal com outro valor e o dotenv NÃO sobrescreve. ` +
          `O Node está usando o valor do terminal, não o do .env. (PowerShell: Remove-Item Env:${key})`,
      );
    }
  }

  const line = raw.split(/\r?\n/).find((l) => l.trimStart().startsWith("SEED_ADMIN_PASSWORD="));
  if (!line) {
    problems.push("SEED_ADMIN_PASSWORD não está no .env.");
  } else {
    const value = line.slice(line.indexOf("=") + 1).trim();
    const quoted = /^(["']).*\1$/.test(value);
    if (!quoted && value.includes("#")) {
      problems.push(
        "SEED_ADMIN_PASSWORD contém '#' sem aspas: o dotenv trata '#' como comentário e CORTA a senha ali. " +
          "O banco recebe só o trecho antes do '#'. Coloque a senha entre aspas duplas no .env.",
      );
    }
    if (quoted) console.log("SEED_ADMIN_PASSWORD está entre aspas (as aspas não fazem parte da senha).");
    const loaded = parsed["SEED_ADMIN_PASSWORD"] ?? "";
    console.log(`SEED_ADMIN_PASSWORD: ${loaded.length} caracteres lidos pelo dotenv (a senha que você digita no login deve ter exatamente esse tamanho).`);
  }
  return problems;
}

async function diagnose() {
  console.log("=== Diagnóstico de acesso do administrador ===\n");
  const problems = checkEnvFile();
  if (problems.length) console.log(`\nAVISOS NA CONFIGURAÇÃO:\n${problems.map((p) => `* ${p}`).join("\n")}`);
  console.log(`\nBanco usado pelo backend: ${describeDatabaseUrl(process.env.DATABASE_URL ?? "")}`);

  const [info] = await prisma
    .$queryRaw<
    { db: string; addr: string | null; port: number | null; version: string }[]
  >`select current_database() as db, host(inet_server_addr()) as addr, inet_server_port() as port, version() as version`
    .catch(() => {
      throw new Error("Não foi possível conectar ao PostgreSQL com essa DATABASE_URL. Confira se o contêiner do Docker está rodando (docker compose ps) e a porta.");
    });
  console.log(`Conectado de fato a: banco "${info?.db}", servidor ${info?.addr ?? "socket local"}:${info?.port} (${info?.version.split(",")[0]})`);

  const [users, customers, orders] = await Promise.all([prisma.user.count(), prisma.customer.count(), prisma.order.count()]);
  console.log(`Dados neste banco: ${users} usuário(s), ${customers} cliente(s), ${orders} pedido(s).`);
  console.log("Se esses números não são os que você espera, o backend está apontando para OUTRO PostgreSQL (ex.: um PostgreSQL instalado no Windows usando a porta 5432 junto com o do Docker).\n");

  const list = await prisma.user.findMany({ orderBy: { createdAt: "asc" } });
  console.log("Usuários:");
  for (const u of list) {
    const parts = u.passwordHash.split("$");
    const formatOk = parts.length === 6 && parts[0] === "scrypt" && parts.slice(1, 4).every((p) => /^\d+$/.test(p));
    const sessions = await prisma.session.count({ where: { userId: u.id, revokedAt: null, expiresAt: { gt: new Date() } } });
    console.log(
      `- "${u.username}" | perfil ${u.role} | ${u.active ? "ativo" : "INATIVO (login recusado)"} | ` +
        `troca de senha obrigatória: ${u.mustChangePassword ? "sim" : "não"} | hash ${formatOk ? "formato ok" : "FORMATO INVÁLIDO"} | sessões abertas: ${sessions}`,
    );
    if (!formatOk) problems.push(`O hash de "${u.username}" não está no formato scrypt$N$r$p$sal$hash.`);
    if (u.username !== u.username.trim().toLowerCase()) problems.push(`O usuário "${u.username}" tem maiúsculas/espaços; o login converte para minúsculas e não o encontraria.`);
  }
  if (!list.some((u) => u.role === "ADMIN")) problems.push("Não há nenhum usuário ADM.");

  const seedUsername = usernameSchema.safeParse(process.env.SEED_ADMIN_USERNAME);
  console.log(`\nUsuário que o login procuraria para SEED_ADMIN_USERNAME: ${seedUsername.success ? `"${seedUsername.data}"` : "(inválido ou ausente)"}`);

  if (flag("--test-senha")) {
    const username = (option("--usuario") ?? (seedUsername.success ? seedUsername.data : "")).trim().toLowerCase();
    const user = await prisma.user.findUnique({ where: { username } });
    if (!user) {
      problems.push(`Não existe usuário "${username}" neste banco.`);
    } else {
      const typed = await askHidden(`Digite a senha de "${username}" (não aparece na tela): `);
      const ok = await verifyPassword(typed, user.passwordHash);
      console.log(ok ? "Resultado: a senha digitada CONFERE com o hash salvo." : "Resultado: a senha digitada NÃO confere com o hash salvo.");
      if (ok && !user.active) problems.push("A senha confere, mas o usuário está INATIVO, por isso o login é recusado.");
      if (!ok) {
        const envPassword = process.env.SEED_ADMIN_PASSWORD;
        if (envPassword && typed !== envPassword) console.log(`Obs.: o que você digitou é diferente do SEED_ADMIN_PASSWORD que o Node leu (${typed.length} vs ${envPassword.length} caracteres).`);
      }
    }
  }

  console.log(problems.length ? `\nRESUMO DOS PROBLEMAS:\n${problems.map((p) => `* ${p}`).join("\n")}` : "\nNenhum problema de configuração encontrado.");
}

async function reset() {
  const rawUsername = option("--usuario") ?? process.env.SEED_ADMIN_USERNAME;
  const parsedUsername = usernameSchema.safeParse(rawUsername);
  if (!parsedUsername.success) throw new Error("Informe o usuário: npm run admin:reset -- --usuario admin");
  const username = parsedUsername.data;

  const user = await prisma.user.findUnique({ where: { username } });
  if (!user) throw new Error(`Não existe o usuário "${username}" neste banco (${describeDatabaseUrl(process.env.DATABASE_URL ?? "")}). Rode "npm run admin:diagnose".`);
  if (user.role !== "ADMIN") throw new Error(`"${username}" não é ADM. Esta ferramenta só redefine a senha de um ADM.`);

  // A senha vem do teclado (padrão) ou de ADMIN_RESET_PASSWORD, nunca do código. Não usamos o .env por causa do '#'.
  const fromEnv = process.env.ADMIN_RESET_PASSWORD;
  const typed = fromEnv ?? (await askHidden("Nova senha temporária (mínimo 8 caracteres): "));
  if (!fromEnv && typed !== (await askHidden("Repita a nova senha: "))) throw new Error("As senhas digitadas são diferentes. Nada foi alterado.");
  const password = passwordSchema.safeParse(typed);
  if (!password.success) throw new Error(password.error.issues[0]?.message ?? "Senha inválida.");

  const passwordHash = await hashPassword(password.data);
  await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: user.id },
      data: { passwordHash, mustChangePassword: true, ...(flag("--ativar") ? { active: true } : {}) },
    });
    await tx.session.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date() } });
    await tx.auditLog.create({
      data: { userId: user.id, action: "user.admin_reset_script", entityType: "user", entityId: user.id },
    });
  });

  // Confere de verdade: relê do banco e testa a senha, como o login faz.
  const saved = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
  const ok = await verifyPassword(password.data, saved.passwordHash);
  console.log(`Banco: ${describeDatabaseUrl(process.env.DATABASE_URL ?? "")}`);
  console.log(ok ? `Senha de "${username}" redefinida e conferida no banco. No próximo login o sistema pedirá uma senha nova.` : "ERRO: a senha gravada não confere. Nada de errado foi tocado além deste usuário; rode admin:diagnose.");
  if (!saved.active) console.log(`Atenção: "${username}" está INATIVO e o login continuará recusado. Use --ativar para reativar.`);
  if (!ok) process.exitCode = 1;
}

async function main() {
  if (command === "diagnose") await diagnose();
  else if (command === "reset") await reset();
  else console.log("Uso: diagnose [--test-senha] [--usuario nome] | reset --usuario nome [--ativar]");
}

main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());

/**
 * Declarações mínimas dos built-ins do Node usados pelo piloto.
 *
 * Por que este arquivo existe: a tarefa determina instalar SOMENTE o pacote
 * oficial `typescript` como devDependency (zero dependências de runtime e
 * nenhuma outra devDependency). Sem `@types/node`, o tsc não conhece os
 * módulos `node:*` nem os globais `process`/`import.meta.url`. Este shim
 * declara apenas o que o código realmente usa — nada mais. Se um dia for
 * permitido instalar `@types/node`, este arquivo pode ser apagado e o
 * tsconfig passa a usar `"types": ["node"]`.
 */

declare module 'node:fs' {
  export function readFileSync(path: string, encoding: 'utf-8'): string;
  export function writeFileSync(path: string, data: string, encoding: 'utf-8'): void;
  /** Escrita binária (ex.: imagem baixada da Shopee para a página de pacotes). */
  export function writeFileSync(path: string, data: Uint8Array): void;
  export function renameSync(oldPath: string, newPath: string): void;
  export function mkdirSync(path: string, options?: { recursive?: boolean }): void;
  export function existsSync(path: string): boolean;
  export function readdirSync(path: string): string[];
  export function rmSync(path: string, options?: { force?: boolean }): void;
}

declare module 'node:path' {
  export function resolve(...paths: string[]): string;
  export function join(...paths: string[]): string;
  export function dirname(path: string): string;
}

declare module 'node:url' {
  export function fileURLToPath(url: string): string;
}

declare module 'node:crypto' {
  export interface Hash {
    update(data: string): Hash;
    digest(encoding: 'hex'): string;
  }
  export function createHash(algorithm: string): Hash;
}

declare const process: {
  env: Record<string, string | undefined>;
  argv: string[];
  pid: number;
  exit(code?: number): never;
  /** regista handler de sinal (ex.: SIGINT/SIGTERM para desligar com elegância). */
  on(event: 'SIGINT' | 'SIGTERM', listener: () => void): void;
};

interface ImportMeta {
  url: string;
}

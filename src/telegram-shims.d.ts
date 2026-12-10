/**
 * Declarações mínimas dos built-ins do Node usados pelo lado Telegram /
 * operações do piloto (dashboard, polling). Arquivo do agente de
 * Telegram/operações — não confundir com o `node-shims.d.ts` do motor.
 *
 * Por que existe: o projeto instala SOMENTE `typescript` como
 * devDependency (zero dependências de runtime, sem @types/node), então o
 * tsc só conhece os módulos declarados em shims. Este arquivo declara
 * apenas o que o lado Telegram/operações realmente usa — nada mais.
 *
 * Se o motor um dia declarar `node:http` no `node-shims.d.ts` dele,
 * APAGUE este arquivo (declaração duplicada do mesmo módulo).
 */

declare module 'node:http' {
  export interface IncomingMessage {
    method?: string;
    url?: string;
    headers: { [key: string]: string | string[] | undefined };
  }
  export interface ServerResponse {
    writeHead(statusCode: number, headers?: Record<string, string>): this;
    end(data?: string): this;
  }
  export interface Server {
    listen(port: number, host: string, callback?: () => void): this;
    once(event: 'error', listener: (err: Error) => void): this;
    close(callback?: () => void): void;
    /** Endereço local após o listen (null antes de escutar). */
    address(): { port: number; address: string } | null;
  }
  export function createServer(
    requestListener?: (req: IncomingMessage, res: ServerResponse) => void,
  ): Server;
}

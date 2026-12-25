export interface Tool {
  description: string;
  inputSchema: object;
  run(input: Record<string, unknown>): Promise<({ type: "text"; text: string } | { type: "image"; data: string; mimeType: string | null })[]>;
}
export class Refused extends Error {}
export const INSTRUCTIONS: string;
export function toolsOf(link: {
  request(method: string, route: string, body?: string | Uint8Array, timeout?: number): Promise<Response>;
  get(route: string): Promise<string>;
  post(route: string, value: unknown): Promise<any>;
  session: string;
  readFile?(file: string): Uint8Array;
}): Record<string, Tool>;

/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Resolución DNS sobre HTTPS
 * ----------------------------------
 * Traducción de DnsResolver.java (v1.7.252).
 *
 * El APK usaba OkHttp con DnsOverHttps para resolver dominios que el DNS
 * del sistema no devolvía, priorizando IPv4. Bun/Node no permiten inyectar
 * un DNS por petición en `fetch`; aquí se expone `lookupDoh()` como utilidad
 * y se usa el DNS del sistema como fallback. Los clientes HTTP pueden
 * consultarla para diagnóstico o para construir conexiones propias.
 */
import { lookup as systemLookup } from "node:dns/promises";
import { getDohProviderUrl } from "./config";

export interface DohAddress {
  address: string;
  family: 4 | 6;
}

interface DohAnswer {
  type: number;
  data: string;
}

interface DohResponse {
  Status?: number;
  Answer?: DohAnswer[];
}

let dnsUrl = getDohProviderUrl();

/** Cambia la URL de DoH (equivalente a DnsResolver.setDnsUrl). */
export function setDnsUrl(url: string): void {
  dnsUrl = url.trim();
}

/** URL de DoH activa. */
export function getDnsUrl(): string {
  return dnsUrl;
}

/** Ordena IPv4 antes que IPv6, como el APK. */
function sortAddresses(addresses: DohAddress[]): DohAddress[] {
  return [...addresses].sort((a, b) => (a.family === 4 ? 0 : 1) - (b.family === 4 ? 0 : 1));
}

async function queryDoh(hostname: string, type: "A" | "AAAA"): Promise<DohAddress[]> {
  const url = new URL(dnsUrl);
  url.searchParams.set("name", hostname);
  url.searchParams.set("type", type);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8_000);
  try {
    const response = await fetch(url, {
      headers: { Accept: "application/dns-json" },
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`DoH HTTP ${response.status}`);

    const data = (await response.json()) as DohResponse;
    const answers = data.Answer ?? [];
    const family = type === "A" ? 4 : 6;
    return answers
      .filter((answer) => answer.type === (type === "A" ? 1 : 28) && typeof answer.data === "string")
      .map((answer) => ({ address: answer.data, family })) as DohAddress[];
  } finally {
    clearTimeout(timer);
  }
}

async function systemAddresses(hostname: string): Promise<DohAddress[]> {
  const result = await systemLookup(hostname, { all: true, family: 0 });
  return result.map((entry) => ({
    address: entry.address,
    family: entry.family === 6 ? 6 : 4,
  })) as DohAddress[];
}

/**
 * Resuelve un host con DoH y cae al DNS del sistema si falla, igual que
 * DnsResolver.lookup. Devuelve las direcciones IPv4 primero.
 */
export async function lookupDoh(hostname: string): Promise<DohAddress[]> {
  const host = hostname.trim();
  if (!host) return [];

  if (dnsUrl) {
    try {
      const [ipv4, ipv6] = await Promise.all([
        queryDoh(host, "A"),
        queryDoh(host, "AAAA"),
      ]);
      const addresses = sortAddresses([...ipv4, ...ipv6]);
      if (addresses.length > 0) return addresses;
    } catch {
      // Se usa el DNS del sistema como en el APK.
    }
  }

  try {
    return sortAddresses(await systemAddresses(host));
  } catch {
    return [];
  }
}

/** Devuelve solo las IPs resueltas (IPv4 primero). */
export async function resolveDoh(hostname: string): Promise<string[]> {
  return (await lookupDoh(hostname)).map((entry) => entry.address);
}

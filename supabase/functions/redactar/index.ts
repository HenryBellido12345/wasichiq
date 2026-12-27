// Redacta el texto de una carta a partir de la idea del usuario.
// Secretos que se cargan en Supabase (nunca en el código):
//   ANTHROPIC_API_KEY   la clave de la API
//   CORREOS_PERMITIDOS  correos que pueden usar el botón, separados por comas
import Anthropic from "npm:@anthropic-ai/sdk";

const CORS = {
  "Access-Control-Allow-Origin": "https://henrybellido12345.github.io",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const resp = (status: number, cuerpo: unknown) =>
  new Response(JSON.stringify(cuerpo), { status, headers: { ...CORS, "Content-Type": "application/json" } });

const SISTEMA = `Redactas cartas formales en español del Perú para una empresa consultora de ingeniería.
Devuelve solo el cuerpo de la carta: sin fecha, número, destinatario, asunto, referencia, saludo inicial "De mi mayor consideración" ni firma, porque la aplicación ya los coloca.
Separa los párrafos con una línea en blanco. Texto plano, sin formato Markdown.
Usa únicamente los datos que recibes. No inventes montos, fechas, números de documentos ni normas; si falta un dato necesario, escribe [completar].
Sé breve y directo, y cierra con la fórmula de despedida habitual.`;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return resp(405, { error: "Método no permitido" });

  // solo usuarios que ingresaron a la app y están en la lista
  const yo = await fetch(`${Deno.env.get("SUPABASE_URL")}/auth/v1/user`, {
    headers: { Authorization: req.headers.get("Authorization") ?? "", apikey: req.headers.get("apikey") ?? "" },
  });
  const correo = yo.ok ? String((await yo.json()).email ?? "").toLowerCase() : "";
  const permitidos = (Deno.env.get("CORREOS_PERMITIDOS") ?? "").toLowerCase().split(",").map((c) => c.trim()).filter(Boolean);
  if (!correo || !permitidos.includes(correo)) return resp(403, { error: "Tu usuario no tiene permiso para redactar" });

  let d: Record<string, string>;
  try { d = await req.json(); } catch { return resp(400, { error: "Pedido no válido" }); }
  const campo = (v: unknown) => String(v ?? "").slice(0, 4000).trim();
  if (!campo(d.idea)) return resp(400, { error: "Escribe la idea de la carta" });

  const datos = [
    ["Idea de la carta", d.idea], ["Asunto", d.asunto], ["Dirigida a", d.para], ["Atención", d.atencion],
    ["Referencias", d.ref], ["Borrador actual", d.cuerpo],
  ].filter(([, v]) => campo(v)).map(([n, v]) => `${n}:\n${campo(v)}`).join("\n\n");

  try {
    const client = new Anthropic();
    const r = await client.beta.messages.create({
      model: "claude-sonnet-5-6",
      max_tokens: 8000,
      output_config: { effort: "low" },
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system: SISTEMA,
      messages: [{ role: "user", content: datos }],
    });
    if (r.stop_reason === "refusal") return resp(422, { error: "No se pudo redactar ese pedido" });
    if (r.stop_reason === "max_tokens") return resp(502, { error: "El texto salió incompleto; acorta la idea" });
    const texto = r.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("").trim();
    return texto ? resp(200, { cuerpo: texto }) : resp(502, { error: "No llegó ningún texto" });
  } catch (e) {
    console.error(e);
    const m = e instanceof Anthropic.AuthenticationError ? "La clave de la API no es válida"
      : e instanceof Anthropic.RateLimitError ? "Demasiados pedidos; espera un momento"
      : e instanceof Anthropic.APIError && /credit balance/i.test(e.message) ? "No hay saldo en la API"
      : "No se pudo redactar ahora";
    return resp(502, { error: m });
  }
});

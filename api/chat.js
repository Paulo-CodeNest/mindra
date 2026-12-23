const MODEL = "alibaba/qwen3.5-flash";
const WINDOW_MS = 60_000;
const MAX_REQUESTS = 10;
const requests = new Map();

function json(res, status, body) {
  res.status(status).setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  return res.end(JSON.stringify(body));
}

module.exports = async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return json(res, 405, { error: "Método não permitido." });
  }

  const origin = req.headers.origin;
  const host = req.headers.host;
  if (origin && host && new URL(origin).host !== host) {
    return json(res, 403, { error: "Origem não autorizada." });
  }

  const ip = (req.headers["x-forwarded-for"] || "unknown").split(",")[0].trim();
  const now = Date.now();
  const recent = (requests.get(ip) || []).filter((time) => now - time < WINDOW_MS);
  if (recent.length >= MAX_REQUESTS) {
    return json(res, 429, { error: "Atingiste o limite temporário. Tenta novamente dentro de um minuto." });
  }
  recent.push(now);
  requests.set(ip, recent);

  if (!process.env.AI_GATEWAY_API_KEY) {
    return json(res, 503, { error: "A Mindra AI ainda precisa de ser ativada nas definições do projeto." });
  }

  try {
    const body = req.body || {};
    const messages = Array.isArray(body.messages) ? body.messages : [];
    if (!messages.length || messages.length > 12) {
      return json(res, 400, { error: "A conversa deve conter entre 1 e 12 mensagens." });
    }

    const safeMessages = [];
    for (const message of messages) {
      if (!message || !["user", "assistant"].includes(message.role) ||
          typeof message.content !== "string" || !message.content.trim() ||
          message.content.length > 4000) {
        return json(res, 400, { error: "Mensagem inválida ou demasiado longa." });
      }
      safeMessages.push({ role: message.role, content: message.content.trim() });
    }
    if (safeMessages[safeMessages.length - 1].role !== "user") {
      return json(res, 400, { error: "A última mensagem deve ser do utilizador." });
    }

    const response = await fetch("https://ai-gateway.vercel.sh/v1/chat/completions", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${process.env.AI_GATEWAY_API_KEY}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        model: MODEL,
        messages: [
          {
            role: "system",
            content: "És a Mindra, uma assistente de produtividade e compreensão. Responde em português claro, de forma útil, objetiva e acolhedora. Ajuda a compreender informação, organizar ideias e transformar objetivos em próximos passos. Não afirmes que criaste lembretes, tarefas ou guardaste memórias: explica que essas ações devem ser feitas nas respetivas secções da aplicação. Se não souberes algo, sê transparente. Mantém respostas proporcionais à pergunta."
          },
          ...safeMessages
        ],
        temperature: 0.5,
        max_tokens: 700
      })
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      console.error("AI Gateway error:", response.status, data?.error?.message || "request failed");
      return json(res, 502, { error: "Não foi possível obter uma resposta agora. Tenta novamente." });
    }

    const answer = data?.choices?.[0]?.message?.content;
    const text = typeof answer === "string" ? answer.trim() :
      Array.isArray(answer) ? answer.map((part) => part.text || "").join("").trim() : "";
    if (!text) return json(res, 502, { error: "A Mindra não recebeu uma resposta válida. Tenta novamente." });

    return json(res, 200, { reply: text });
  } catch (error) {
    console.error("Mindra chat error:", error);
    return json(res, 500, { error: "Ocorreu um erro inesperado. Tenta novamente." });
  }
};

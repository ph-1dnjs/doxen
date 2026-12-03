import MarkdownIt from "markdown-it";

const decode = new MarkdownIt().utils.unescapeAll;

// In-memory comments for the opt-in local preview. No deployment credentials or storage.
export function previewComments(getSite) {
  const documents = new Map();
  return async (req, res, url) => {
    const send = (status, data) => {
      res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store", "X-Doxen-Viewer": "preview@example.com", "X-Doxen-Avatar-Index": "1" });
      res.end(JSON.stringify(data));
    };
    try {
      let data = {};
      if (req.method !== "GET") {
        let body = "";
        for await (const chunk of req) {
          body += chunk;
          if (body.length > 65536) return send(413, { error: "댓글이 너무 깁니다." });
        }
        data = JSON.parse(body);
      }
      const document = url.searchParams.get("document") || data.document || [...documents].find(([, items]) => items.some(item => item.id === data.id))?.[0];
      const doc = getSite().documents.find(item => item.id === document);
      if (!doc) return send(404, { error: "문서를 찾을 수 없습니다." });
      if (!documents.has(document)) {
        const samples = [];
        const occurrences = new Map();
        const seeded = new Set();
        for (const match of doc.html.matchAll(/<(h[1-6]|p|li|pre|blockquote|td|th)\b[^>]*>([\s\S]*?)<\/\1>/gi)) {
          const text = decode(match[2].replace(/<[^>]*>/g, "")).trim();
          const occurrence = occurrences.get(text) || 0;
          occurrences.set(text, occurrence + 1);
          const kind = match[1] === "p" ? "문단" : match[1] === "td" ? "표" : null;
          if (!kind || !text || seeded.has(kind)) continue;
          seeded.add(kind);
          samples.push({ id: `preview-${kind}`, block: JSON.stringify([text, occurrence]), author: "preview@example.com", avatar_index: 1, mine: true, quote: "", body: `${kind} 레이아웃 확인용 샘플 댓글입니다. 로컬 서버를 재시작하면 초기화됩니다.`, resolved: 0, created_at: new Date().toISOString() });
        }
        documents.set(document, samples);
      }
      const comments = documents.get(document);
      if (req.method === "GET") return send(200, comments);
      if (req.method === "POST") {
        if (!data.block || !data.body?.trim()) return send(400, { error: "댓글 내용을 입력하세요." });
        const item = { ...data, id: crypto.randomUUID(), author: "preview@example.com", avatar_index: 1, mine: true, created_at: new Date().toISOString(), resolved: 0 };
        comments.push(item);
        return send(201, item);
      }
      if (req.method === "PATCH") comments.forEach(item => { if (item.block === data.block) item.resolved = data.resolved ? 1 : 0; });
      else if (req.method === "PUT") {
        const item = comments.find(item => item.id === data.id);
        if (!item || !data.body?.trim()) return send(400, { error: "수정할 댓글을 확인하세요." });
        item.body = data.body.trim();
      } else if (req.method === "DELETE") {
        const index = comments.findIndex(item => item.id === data.id);
        if (index >= 0) comments.splice(index, 1);
      } else return send(405, { error: "지원하지 않는 요청입니다." });
      return send(200, {});
    } catch { return send(400, { error: "댓글 요청을 확인하세요." }); }
  };
}

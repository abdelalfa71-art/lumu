export default {
  async fetch(req, env) {
    const u = new URL(req.url);
    if (u.pathname === "/sante") return Response.json({ ok: true, d1: !!env.DB, r2: !!env.MEDIA });
    return new Response("Lumu API", { status: 200 });
  }
};

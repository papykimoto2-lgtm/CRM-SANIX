import { readPublicPage, validatePublicWebUrl } from "./firecrawl.ts";

Deno.test("Firecrawl URL validation accepts public HTTPS pages", () => {
  const url = validatePublicWebUrl("https://www.example.ci/contact#top");
  if (url.toString() !== "https://www.example.ci/contact") throw new Error("URL should be normalized and fragment removed");
});

Deno.test("Firecrawl URL validation rejects non-HTTPS schemes", () => {
  let rejected = false;
  try { validatePublicWebUrl("http://example.ci"); } catch { rejected = true; }
  if (!rejected) throw new Error("HTTP URL should be rejected");
});

Deno.test("Firecrawl URL validation rejects local and literal IP hosts", () => {
  for (const value of ["https://localhost", "https://127.0.0.1", "https://192.168.1.10", "https://service.internal"]) {
    let rejected = false;
    try { validatePublicWebUrl(value); } catch { rejected = true; }
    if (!rejected) throw new Error(`Expected rejection for ${value}`);
  }
});

Deno.test("Firecrawl URL validation rejects credentials and nonstandard ports", () => {
  for (const value of ["https://user:pass@example.com", "https://example.com:8443"]) {
    let rejected = false;
    try { validatePublicWebUrl(value); } catch { rejected = true; }
    if (!rejected) throw new Error(`Expected rejection for ${value}`);
  }
});


Deno.test("Lecteur public : lit une page HTTPS et extrait les informations visibles", async () => {
  const page = await readPublicPage("https://www.example.ci/contact#section", async () => new Response(
    "<html><head><title>Menuiserie Alpha</title><meta name='description' content='Menuiserie aluminium à Abidjan'></head><body><h1>Menuiserie Alpha</h1><p>Adresse : Cocody, Abidjan. Téléphone : +225 07 00 00 00 00. E-mail : contact@example.ci.</p></body></html>",
    { status: 200, headers: { "content-type": "text/html; charset=utf-8" } },
  ));
  if (page.source_url !== "https://www.example.ci/contact") throw new Error("URL source normalisée attendue");
  if (!page.title.includes("Menuiserie Alpha") || !page.content_text.includes("contact@example.ci")) throw new Error("Le contenu réellement lu doit être restitué");
});

Deno.test("Lecteur public : revalide les redirections et refuse un hôte local", async () => {
  let rejected = false;
  try {
    await readPublicPage("https://www.example.ci", async () => new Response(null, {
      status: 302, headers: { location: "https://127.0.0.1/admin" },
    }));
  } catch { rejected = true; }
  if (!rejected) throw new Error("Une redirection vers une IP locale doit être refusée");
});

Deno.test("Lecteur public : refuse les types de contenu non textuels", async () => {
  let rejected = false;
  try {
    await readPublicPage("https://www.example.ci/file.pdf", async () => new Response("PDF", {
      status: 200, headers: { "content-type": "application/pdf" },
    }));
  } catch { rejected = true; }
  if (!rejected) throw new Error("Les PDF et binaires ne doivent pas être interprétés comme des pages HTML");
});

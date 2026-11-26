import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "./tmp.js";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { findRelated, nameMatches, repoFromUrl, siblingFolders } from "../src/core/suggest.js";

let disk: string;
let src: string;
const put = async (rel: string, body: string) => {
  await mkdir(dirname(join(src, rel)), { recursive: true });
  await writeFile(join(src, rel), body);
};
const run = async (siblings: string[] = [], self: string[] = ["orders"]) =>
  findRelated(src, { self, siblings: siblings.map((s) => join(disk, s)) });
const names = (r: { name: string }[]) => r.map((x) => x.name).sort();

beforeEach(async () => {
  disk = await mkdtemp(join(tmpdir(), "sv-related-"));
  src = join(disk, "orders");
  await mkdir(src, { recursive: true });
});
afterEach(() => rm(disk, { recursive: true, force: true }));

describe("names", () => {
  it("matches a folder by its last or first words, short names exactly", () => {
    expect(nameMatches("worker", "shop-worker")).toBe(true);
    expect(nameMatches("@acme/billing", "billing")).toBe(true);
    expect(nameMatches("billing-client", "billing")).toBe(true);
    expect(nameMatches("web", "web")).toBe(true);
    expect(nameMatches("web", "shop-web")).toBe(false);
    expect(nameMatches("worker", "networking")).toBe(false);
  });
  it("reads the repo out of a git URL", () => {
    expect(repoFromUrl("git@github.com:acme/billing.git")).toBe("billing");
    expect(repoFromUrl("https://dev.azure.com/acme/_git/payments")).toBe("payments");
  });
});

describe("findRelated: each kind of evidence", () => {
  it("internal package dependencies: same scope, same prefix, file: and workspace:", async () => {
    await put("package.json", JSON.stringify({
      name: "@acme/orders",
      dependencies: { "@acme/billing-client": "^1.0.0", react: "^19", "auth-lib": "file:../auth-lib", "acme-ui": "workspace:*" },
    }, null, 2));
    const r = await run(["auth-lib", "billing"]);
    expect(names(r)).toEqual(["acme-ui", "auth-lib", "billing-client"]);
    const billing = r.find((x) => x.name === "billing-client")!;
    expect(billing.candidate_paths).toEqual([join(disk, "billing")]);
    expect(billing.evidence[0]).toMatchObject({ file: "package.json", line: 4, text: '"@acme/billing-client": "^1.0.0",' });
  });

  it("API base URLs, hostnames and env names; not localhost, IPs, public hosts or infrastructure", async () => {
    await put("src/clients.ts", [
      'const pay = process.env.PAYMENTS_BASE_URL ?? "http://payments:8080";',
      'const inv = "https://inventory.internal.acme.io/v1";',
      'const x = ["http://localhost:3000", "http://10.0.0.4", "https://github.com/acme/x", "https://api.stripe.com"];',
      "const db = process.env.DATABASE_URL; const mq = process.env.AMQP_URL;",
    ].join("\n"));
    const r = await run(["payments"]);
    expect(names(r)).toEqual(["inventory", "payments"]);
    expect(r[0]).toMatchObject({ name: "payments", candidate_paths: [join(disk, "payments")] });
    expect(r[0]!.evidence).toHaveLength(1);
  });

  it("queue and topic names count only when a word in them is a sibling folder", async () => {
    await put("src/bus.py", ['channel.basic_publish("", "fulfilment.orders", body)', 'topic = "order.created"', 'channel.queue_declare("audit")'].join("\n"));
    const r = await run(["fulfilment", "orders-archive"]);
    expect(names(r)).toEqual(["fulfilment"]);
    expect(r[0]!.evidence[0]).toMatchObject({ file: "src/bus.py", line: 1 });
  });

  it("git remotes (not its own) and submodules", async () => {
    await put(".git/config", '[remote "origin"]\n\turl = git@github.com:acme/orders.git\n[remote "upstream"]\n\turl = git@github.com:acme/orders-core.git\n');
    await put(".gitmodules", '[submodule "shared"]\n\tpath = vendor-shared\n\turl = https://github.com/acme/shared-protos.git\n');
    const r = await run(["shared-protos"]);
    expect(names(r)).toEqual(["orders-core", "shared-protos", "vendor-shared"]);
    expect(r[0]).toMatchObject({ name: "shared-protos", candidate_paths: [join(disk, "shared-protos")] });
  });

  it("docker-compose services and build contexts, and k8s object names", async () => {
    await put("docker-compose.yml", "services:\n  orders:\n    build: .\n  billing:\n    build: ../billing\n  redis:\n    image: redis\n");
    await put("deploy/k8s/svc.yaml", "apiVersion: v1\nkind: Service\nmetadata:\n  name: shipping\nspec:\n  selector:\n    app: shipping\n");
    const r = await run(["billing", "shipping"]);
    expect(names(r)).toEqual(["billing", "shipping"]);
    expect(r.find((x) => x.name === "billing")!.evidence.map((e) => e.line)).toEqual([4, 5]);
    expect(r.find((x) => x.name === "shipping")!.evidence[0]).toMatchObject({ file: "deploy/k8s/svc.yaml", line: 4 });
  });

  it("docs that name another repo: a repo URL, or a sibling named as a repo or service", async () => {
    await put("README.md", "# Orders\n\nEvents go to the `notifier` service.\nSee https://github.com/acme/catalog for products.\nThe docs folder has more.\n");
    const r = await run(["notifier", "docs", "catalog"]);
    expect(names(r)).toEqual(["catalog", "notifier"]);
    expect(r.find((x) => x.name === "notifier")!.evidence[0]).toEqual({ file: "README.md", line: 3, text: "Events go to the `notifier` service." });
  });

  it("never reads .env files, nor follows a link out of the source", async () => {
    await put(".env", "BILLING_URL=http://billing:9000\n");
    await put(".env.example", "SHIPPING_URL=http://shipping:9000\n");
    await mkdir(join(disk, "outside"), { recursive: true });
    await writeFile(join(disk, "outside", "x.js"), 'fetch("http://secret:1")');
    await symlink(join(disk, "outside"), join(src, "linked"));
    expect(names(await run())).toEqual(["shipping"]);
  });

  it("leaves out the project's own sources", async () => {
    await put("src/a.js", 'fetch("http://web:8080/x"); fetch("http://orders:1/y")');
    expect(names(await run(["web"], ["orders", "web"]))).toEqual([]);
  });
});

describe("siblingFolders", () => {
  it("lists folders only, no dot-folders or links, and does not look inside", async () => {
    await mkdir(join(disk, "web", "src"), { recursive: true });
    await mkdir(join(disk, ".cache"));
    await writeFile(join(disk, "notes.txt"), "x");
    await symlink(join(disk, "web"), join(disk, "web-link"));
    expect(await siblingFolders([disk])).toEqual([join(disk, "orders"), join(disk, "web")]);
  });
});

import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "./tmp.js";
import { join } from "node:path";
import { icons } from "lucide-react";
import { parse } from "yaml";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  checkProperties,
  checkToolboxFiles,
  checkToolboxText,
  createToolbox,
  createType,
  fillTemplate,
  findType,
  loadToolbox,
  newToolboxFile,
  scaffoldToolbox,
  type ToolboxDirs,
} from "../src/core/types.js";
import { pascal } from "../src/app/TypeIcon.js";
import { harness, type Harness } from "./mcp-helpers.js";

/** Tony, 22 Nov 2026: the five built-in toolboxes and what is in each. */
const BUILT_IN: Record<string, string[]> = {
  Software: ["Service", "Frontend", "API", "Database", "Cache", "Queue", "Worker", "Auth", "Gateway", "External system", "User/Actor"],
  Cloud: ["Compute", "Container", "Function", "Object storage", "Block storage", "Load balancer", "CDN", "DNS", "VPC/Network", "Secrets", "Monitoring"],
  AWS: ["EC2", "Lambda", "ECS", "EKS", "S3", "RDS", "DynamoDB", "SQS", "SNS", "EventBridge", "API Gateway", "CloudFront", "Route 53", "Cognito", "IAM", "CloudWatch", "VPC"],
  Azure: [
    "Virtual Machine", "Functions", "App Service", "AKS", "Container Apps", "Blob Storage", "Azure SQL", "Cosmos DB",
    "Service Bus", "Event Grid", "API Management", "Front Door", "Entra ID", "Key Vault", "Monitor", "VNet",
  ],
  Docs: ["PRD", "SDD", "MDD", "Feature doc", "ADR", "Runbook", "Plain doc"],
};

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24"/></svg>';

describe("toolboxes in YAML", () => {
  let tmp: string;
  let user: string;
  let data: string;
  let dirs: ToolboxDirs;
  beforeEach(async () => {
    tmp = await mkdtemp(join(tmpdir(), "sv-tb-"));
    user = join(tmp, "home", "toolboxes");
    data = join(tmp, "project");
    await mkdir(user, { recursive: true });
    await mkdir(join(data, "toolboxes"), { recursive: true });
    dirs = { user };
  });
  afterEach(() => rm(tmp, { recursive: true, force: true }));
  const put = (file: string, text: string) => mkdir(join(file, ".."), { recursive: true }).then(() => writeFile(file, text));

  it("ships five toolboxes, in bar order, with every type Tony listed and no errors", async () => {
    const tb = await loadToolbox(null, { user: null });
    expect(tb.errors).toEqual([]);
    expect(tb.toolboxes.map((t) => t.name)).toEqual(Object.keys(BUILT_IN));
    for (const t of tb.toolboxes) {
      expect([...t.types, ...t.docs].map((x) => x.name), t.id).toEqual(BUILT_IN[t.name]);
      expect(t).toMatchObject({ source: "built-in", enabled: true });
    }
    // Ids are unique across toolboxes; the vendor ones carry the vendor's prefix.
    const ids = tb.types.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const t of tb.toolboxes.find((x) => x.id === "aws")!.types) expect(t.id).toMatch(/^aws-/);
    for (const t of tb.toolboxes.find((x) => x.id === "azure")!.types) expect(t.id).toMatch(/^azure-/);
    // The ids modules already use still work.
    for (const id of ["service", "frontend", "api", "database", "queue", "external", "auth"]) expect(ids).toContain(id);
  });

  it("every built-in icon is a lucide icon that exists (no vendor icon sets are bundled)", async () => {
    const tb = await loadToolbox(null, { user: null });
    const all = [...tb.toolboxes, ...tb.types, ...tb.docs];
    for (const x of all) {
      expect(x.icon, x.id).toMatch(/^lucide:[a-z0-9-]+$/);
      expect(icons[pascal(x.icon) as keyof typeof icons], `${x.id}: ${x.icon}`).toBeDefined();
      expect(x.icon_svg).toBeUndefined();
    }
  });

  it("each Software type has its tier, top to bottom; externals go to the right", async () => {
    const tb = await loadToolbox(null, { user: null });
    const sw = tb.types.filter((t) => t.toolbox === "software");
    const tier = Object.fromEntries(sw.map((t) => [t.id, t.tier]));
    expect(tier).toMatchObject({ actor: 0, frontend: 1, gateway: 2, api: 3, service: 4, auth: 4, worker: 5, queue: 5, database: 6, cache: 6 });
    expect(findType(sw, "external")).toMatchObject({ side: "right" });
    expect(findType(sw, "external").tier).toBeUndefined();
    expect(checkToolboxText("name: X\ntypes:\n  - { id: x-a, name: A, tier: 9 }\n", "x.yaml").errors).toHaveLength(1);
    expect(checkToolboxText("name: X\ntypes:\n  - { id: x-a, name: A, side: left }\n", "x.yaml").errors).toHaveLength(1);
    expect(checkToolboxText("name: X\ntypes:\n  - { id: x-a, name: A, tier: 2 }\n", "x.yaml").errors).toEqual([]);
  });

  it("the Docs toolbox has the doc types with their templates", async () => {
    const { docs } = await loadToolbox(null, { user: null });
    for (const d of docs) expect(d.template, d.id).toMatch(/^# \{\{title\}\}/);
    expect(docs.find((d) => d.id === "adr")!.folder).toBe("docs/adr");
    expect(docs.find((d) => d.id === "plain")!.title).toBe("{{module}} notes");
    expect(fillTemplate("# {{title}} for {{ module }} {{nope}}", { title: "T", module: "M" })).toBe("# T for M {{nope}}");
  });

  it("loads built-in, then user, then project; a later file overrides or extends by id", async () => {
    // The user swaps EC2's icon for an official SVG they downloaded, and renames the AWS toolbox.
    await put(join(user, "icons", "ec2.svg"), SVG);
    await put(join(user, "aws-icons.yaml"), "id: aws\nname: Amazon\ntypes:\n  - { id: aws-ec2, icon: ./icons/ec2.svg }\n");
    // The user adds a toolbox; the project extends it and overrides one of its types.
    await put(join(user, "telecoms.yaml"), "name: Telecoms\nicon: lucide:radio-tower\ntypes:\n  - { id: telecoms-sbc, name: SBC, color: teal }\n  - { id: telecoms-hlr, name: HLR }\n");
    await put(join(data, "toolboxes", "telecoms.yaml"), "types:\n  - { id: telecoms-sbc, name: Session Border Controller }\n  - { id: telecoms-ims, name: IMS core }\n");
    // And the project renames the user's AWS toolbox back.
    await put(join(data, "toolboxes", "aws.yaml"), "name: AWS (ours)\n");

    const tb = await loadToolbox(data, dirs);
    expect(tb.errors).toEqual([]);
    const aws = tb.toolboxes.find((t) => t.id === "aws")!;
    expect(aws).toMatchObject({ name: "AWS (ours)", source: "built-in" });
    expect(aws.files.map((f) => f.split(/[\\/]/).slice(-2).join("/"))).toEqual(["toolboxes/aws.yaml", "toolboxes/aws-icons.yaml", "toolboxes/aws.yaml"]);
    const ec2 = aws.types.find((t) => t.id === "aws-ec2")!;
    expect(ec2).toMatchObject({ name: "EC2", color: "orange", icon: "./icons/ec2.svg", toolbox: "aws" });
    expect(Buffer.from(ec2.icon_svg!.replace("data:image/svg+xml;base64,", ""), "base64").toString()).toBe(SVG);
    expect(aws.types).toHaveLength(17);

    const tel = tb.toolboxes.find((t) => t.id === "telecoms")!;
    expect(tel).toMatchObject({ name: "Telecoms", icon: "lucide:radio-tower", source: "user" });
    expect(tel.types.map((t) => [t.id, t.name, t.color])).toEqual([
      ["telecoms-sbc", "Session Border Controller", "teal"],
      ["telecoms-hlr", "HLR", "slate"],
      ["telecoms-ims", "IMS core", "slate"],
    ]);
    // A toolbox with no order (100) goes after the built-in ones.
    expect(tb.toolboxes.map((t) => t.id)).toEqual(["software", "cloud", "aws", "azure", "docs", "telecoms"]);
  });

  it("errors name the file and the line; a bad entry is left out, the rest of the file still loads", async () => {
    const bad = join(data, "toolboxes", "mixed.yaml");
    await put(bad, "name: Mixed\ntypes:\n  - id: ok-thing\n    name: OK\n  - id: Not An Id\n    name: Bad\n  - id: mixed-color\n    name: Gold\n    color: gold\n");
    await put(join(data, "toolboxes", "broken.yaml"), "name: [unclosed\n");
    await put(join(data, "toolboxes", "typo.yaml"), "name: Typo\nicno: lucide:x\n");
    await put(join(data, "toolboxes", "clash.yaml"), "types:\n  - { id: aws-s3, name: My S3 }\n  - { id: clash-new }\n");
    const tb = await loadToolbox(data, dirs);
    const at = (f: string) => tb.errors.filter((e) => e.file.endsWith(f)).map((e) => `${e.line}: ${e.message}`);
    expect(at("mixed.yaml")).toEqual(["5: types[1].id: an id is lower-case letters, digits, - and _", expect.stringMatching(/^9: types\[2\]\.color: /)]);
    expect(tb.toolboxes.find((t) => t.id === "mixed")!.types.map((t) => t.id)).toEqual(["ok-thing"]);
    expect(at("broken.yaml")).toHaveLength(1);
    expect(at("typo.yaml")).toEqual(['2: unknown field "icno"']);
    expect(at("clash.yaml")).toEqual([
      "2: type aws-s3 is already in toolbox aws; give it another id (e.g. clash-aws-s3)",
      expect.stringMatching(/^3: type clash-new: name is needed/),
    ]);
    // The built-in S3 is untouched.
    expect(findType(tb.types, "aws-s3").name).toBe("S3");
  });

  it("an icon is lucide:<name> or ./icons/<file>.svg inside the toolbox's folder", async () => {
    for (const icon of ["../x.svg", "./icons/../../x.svg", "/etc/x.svg", "./x.png", "Lucide:Box"])
      expect(checkToolboxText(`name: X\nicon: "${icon}"\n`, "x.yaml").errors, icon).toHaveLength(1);
    for (const icon of ["lucide:box", "box", "./icons/aws/ec2.svg", "./logo.svg"]) expect(checkToolboxText(`name: X\nicon: "${icon}"\n`, "x.yaml").errors, icon).toEqual([]);
    // A missing or non-SVG file is reported, and the lucide box is drawn instead.
    await put(join(data, "toolboxes", "icons", "fake.svg"), "not an svg");
    await put(join(data, "toolboxes", "own.yaml"), "name: Own\nicon: ./icons/none.svg\ntypes:\n  - { id: own-a, name: A, icon: ./icons/fake.svg }\n");
    const tb = await loadToolbox(data, dirs);
    expect(tb.errors.map((e) => e.message)).toEqual([expect.stringMatching(/icons\/none\.svg was not found/), expect.stringMatching(/fake\.svg is not an SVG/)]);
    expect(tb.toolboxes.find((t) => t.id === "own")!.icon_svg).toBeUndefined();
  });

  it("Settings turns a toolbox off per project; its types still draw", async () => {
    await writeFile(join(data, "settings.json"), JSON.stringify({ disabled_toolboxes: ["azure", "cloud"] }));
    const tb = await loadToolbox(data, dirs);
    expect(tb.toolboxes.filter((t) => t.enabled).map((t) => t.id)).toEqual(["software", "aws", "docs"]);
    expect(tb.types.some((t) => t.id === "azure-vm")).toBe(true);
  });

  it("create_type adds to a toolbox in the project's folder, extending a built-in one by id", async () => {
    await createType(data, { toolbox: "aws", name: "Step Functions", id: "aws-step-functions", icon: "lucide:workflow", color: "pink" });
    const file = join(data, "toolboxes", "aws.yaml");
    expect(parse(await readFile(file, "utf8"))).toEqual({ id: "aws", types: [{ id: "aws-step-functions", name: "Step Functions", icon: "lucide:workflow", color: "pink" }] });
    let tb = await loadToolbox(data, dirs);
    expect(tb.toolboxes.find((t) => t.id === "aws")!.types.map((t) => t.id).at(-1)).toBe("aws-step-functions");

    // Changing it again replaces the entry; comments a person wrote are kept.
    await writeFile(file, `# ours\n${await readFile(file, "utf8")}`);
    await createType(data, { toolbox: "aws", id: "aws-step-functions", name: "Step Functions", color: "violet" });
    const text = await readFile(file, "utf8");
    expect(text).toMatch(/^# ours/);
    expect(parse(text).types).toEqual([{ id: "aws-step-functions", name: "Step Functions", color: "violet" }]);

    // No toolbox: Custom. A doc type: Docs.
    await createType(data, { name: "Cache tier", properties: [{ name: "ttl", type: "number", default: 60 }] });
    await createType(data, { name: "Threat model", template: "# {{title}}\n\n## Threats\n" } as never, { kind: "doc" });
    tb = await loadToolbox(data, dirs);
    expect(tb.toolboxes.find((t) => t.id === "custom")).toMatchObject({ name: "Custom", source: "project", types: [expect.objectContaining({ id: "cache-tier" })] });
    expect(tb.toolboxes.find((t) => t.id === "docs")!.docs.map((d) => d.id).at(-1)).toBe("threat-model");
    await expect(createType(data, { name: "X", color: "gold" as never })).rejects.toThrow();
  });

  it("create_toolbox makes a new toolbox file and refuses one that is already there", async () => {
    const made = await createToolbox(data, { name: "GCP", icon: "lucide:cloud", types: [{ id: "gcp-run", name: "Cloud Run", icon: "lucide:container" }] });
    expect(made.id).toBe("gcp");
    expect(await readFile(made.file, "utf8")).toMatch(/^# yaml-language-server: \$schema=https:\/\/.*toolbox\.schema\.json\n/);
    expect((await loadToolbox(data, dirs)).toolboxes.find((t) => t.id === "gcp")!.types.map((t) => t.name)).toEqual(["Cloud Run"]);
    await expect(createToolbox(data, { name: "GCP" })).rejects.toThrow(/already/);
    await expect(createToolbox(data, { name: "Bad", types: [{ id: "Bad" }] })).rejects.toThrow(/bad\.yaml:\d+/);
  });

  it("toolbox new scaffolds a file that passes the check, and never overwrites one", async () => {
    expect(checkToolboxText(scaffoldToolbox("Kubernetes"), "k.yaml").errors).toEqual([]);
    const file = await newToolboxFile(join(tmp, "out"), "Kubernetes");
    expect(file).toMatch(/kubernetes\.yaml$/);
    const checked = await checkToolboxFiles([file], { user: null });
    expect(checked.errors).toEqual([]);
    expect(checked.toolbox.toolboxes.find((t) => t.id === "kubernetes")!.types.map((t) => t.id)).toEqual(["kubernetes-example"]);
    await expect(newToolboxFile(join(tmp, "out"), "Kubernetes")).rejects.toThrow(/already exists/);
  });

  it("checks property values against the type", async () => {
    const db = findType((await loadToolbox(null, { user: null })).types, "database");
    expect(checkProperties(db, { engine: "MySQL", managed: "false", note: 3 })).toEqual({ engine: "MySQL", managed: false, note: "3" });
    expect(() => checkProperties(db, { engine: "Oracle 7" })).toThrow(/one of/);
    expect(() => checkProperties(db, { managed: "maybe" })).toThrow(/true or false/);
  });
});

describe("toolboxes through MCP", () => {
  let h: Harness;
  afterEach(() => h?.close());

  it("list_toolboxes, list_types (by toolbox), create_type, create_toolbox, and add_module with a vendor type", async () => {
    h = await harness();
    const listed = await h.data("list_toolboxes");
    expect(listed.toolboxes.map((t: { id: string }) => t.id)).toEqual(["software", "cloud", "aws", "azure", "docs"]);
    expect(listed.toolboxes[2]).toMatchObject({ name: "AWS", source: "built-in", enabled: true, types: expect.arrayContaining(["aws-lambda"]) });
    expect(listed.errors).toEqual([]);

    const aws = await h.data("list_types", { toolbox: "aws" });
    expect(aws.types).toHaveLength(17);
    expect(aws.docs).toEqual([]);
    expect(aws.types[0]).not.toHaveProperty("icon_svg");
    expect((await h.call("list_types", { toolbox: "gcp" })).isError).toBe(true);

    // The AI makes a toolbox and a type for the user; both show at once.
    expect(await h.data("create_toolbox", { name: "GCP", icon: "lucide:cloud", types: [{ id: "gcp-run", name: "Cloud Run" }] })).toMatchObject({ id: "gcp", types: ["gcp-run"] });
    expect(await h.data("create_type", { toolbox: "gcp", name: "Pub/Sub", id: "gcp-pubsub", icon: "lucide:rss", color: "pink" })).toMatchObject({ id: "gcp-pubsub", toolbox: "gcp" });
    expect((await h.data("list_types", { toolbox: "gcp" })).types.map((t: { id: string }) => t.id)).toEqual(["gcp-run", "gcp-pubsub"]);
    expect((await h.call("create_toolbox", { name: "GCP" })).isError).toBe(true);
    expect((await h.call("create_type", { name: "X", icon: "../evil.svg" })).isError).toBe(true);
    // A user-level toolbox goes in the session's home folder.
    await h.data("create_toolbox", { name: "Telecoms", scope: "user", types: [{ id: "telecoms-sbc", name: "SBC" }] });
    expect(await readFile(join(h.home, "toolboxes", "telecoms.yaml"), "utf8")).toMatch(/telecoms-sbc/);
    expect((await h.data("list_toolboxes")).toolboxes.find((t: { id: string }) => t.id === "telecoms").source).toBe("user");

    await h.call("add_module", { view: "high-level", name: "Thumbnails", type: "aws-lambda", properties: { memory: 1024 }, layout: "keep" });
    let m = (await h.spatial.views.get("high-level")).modules.find((x) => x.name === "Thumbnails")!;
    expect(m).toMatchObject({ type: "aws-lambda", properties: { memory: 1024 } });
    await h.call("add_module", { view: "high-level", name: "Orders DB", type: "Database", properties: { engine: "MySQL" }, layout: "keep" });
    expect((await h.call("add_module", { view: "high-level", name: "X", type: "nope" })).isError).toBe(true);
    expect((await h.call("add_module", { view: "high-level", name: "Y", type: "database", properties: { engine: "Oracle 7" } })).isError).toBe(true);
    await h.call("update_module", { module: "Orders DB", properties: { managed: false } });
    m = (await h.spatial.views.get("high-level")).modules.find((x) => x.name === "Orders DB")!;
    expect(m.properties).toEqual({ engine: "MySQL", managed: false });
    await h.call("update_module", { module: "Orders DB", type: "cache" });
    expect((await h.call("get_view", { view: "high-level" })).text).toContain('Type="cache"');
  });

  it("create_doc makes a doc from a Docs type's template and pins it to the module", async () => {
    h = await harness();
    await h.call("add_module", { view: "high-level", name: "Payments", type: "service", layout: "keep" });
    const made = await h.data("create_doc", { type: "PRD", module: "Payments", view: "high-level" });
    expect(made).toMatchObject({ path: "docs/payments-prd.md", type: "prd", title: "Payments PRD", pin: { kind: "module", view_id: "high-level" } });
    expect(await readFile(join(h.spatial.root, "docs/payments-prd.md"), "utf8")).toMatch(/^# Payments PRD\n\n## Problem/);
    expect((await h.data("create_doc", { type: "prd", module: "Payments" })).path).toBe("docs/payments-prd-2.md");
    expect((await h.data("create_doc", { type: "adr", module: "Payments", title: "Use Stripe" })).path).toBe("docs/adr/use-stripe.md");
    expect((await h.call("create_doc", { type: "nope" })).isError).toBe(true);
    // A doc type the AI made, through create_type.
    await h.data("create_type", { kind: "doc", name: "Postmortem", template: "# {{title}}\n\nDate: {{date}}\n" });
    expect((await h.data("create_doc", { type: "postmortem", title: "Outage" })).path).toBe("docs/outage.md");
    expect((await h.call("create_type", { kind: "doc", name: "Bad", size: { w: 100, h: 40 } })).isError).toBe(true);
  });
});

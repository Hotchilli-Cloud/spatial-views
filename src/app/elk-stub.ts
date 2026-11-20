/** Stands in for elkjs, which is not bundled (see vite.config.ts). */
export default class ELK {
  constructor() {
    throw new Error("The ELK layout is not included in Spatial Views; use Mermaid's default layout.");
  }
}

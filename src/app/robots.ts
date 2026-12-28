import type { MetadataRoute } from "next";

/** A personal board: every page a search robot opens is read from a database with limited free downloads. */
export default function robots(): MetadataRoute.Robots {
  return { rules: { userAgent: "*", disallow: "/" } };
}

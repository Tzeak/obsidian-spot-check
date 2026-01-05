import { TFile } from "obsidian";

export interface FrontmatterData {
	location?: string;
	coordinates?: string[];
	address?: string;
	tags?: string[];
	aliases?: string[];
	category?: string;
	instagram?: string;
	yelp?: string;
	website?: string;
	socials?: string[];
	[key: string]: unknown;
}

/**
 * Parse frontmatter from markdown content
 */
export function parseFrontmatter(content: string): {
	frontmatter: FrontmatterData | null;
	body: string;
} {
	// More flexible regex that handles optional newline after closing ---
	const frontmatterRegex = /^---\s*\n([\s\S]*?)\n---(\s*\n?)([\s\S]*)$/;
	const match = content.match(frontmatterRegex);

	if (!match || !match[1]) {
		return { frontmatter: null, body: content };
	}

	const frontmatterText = match[1];
	const body = match[3] || "";

	try {
		// Simple YAML parser for basic key-value pairs and arrays
		const frontmatter: FrontmatterData = {};
		const lines = frontmatterText.split("\n");

		let arrayKey: string | null = null;

		for (let i = 0; i < lines.length; i++) {
			const line = lines[i];
			if (!line) continue;

			const trimmed = line.trim();

			// Skip empty lines
			if (trimmed.length === 0) continue;

			// Check if we're in an array (handles both "- value" and "  - value" formats)
			if (trimmed.startsWith("- ")) {
				if (arrayKey) {
					let value = trimmed.substring(2).trim();
					// Handle quoted strings - remove outer quotes but preserve content
					if (
						(value.startsWith('"') && value.endsWith('"')) ||
						(value.startsWith("'") && value.endsWith("'"))
					) {
						value = value.slice(1, -1);
						// Unescape escaped quotes
						value = value.replace(/\\"/g, '"').replace(/\\'/g, "'");
					}
					if (!frontmatter[arrayKey]) {
						frontmatter[arrayKey] = [];
					}
					(frontmatter[arrayKey] as string[]).push(value);
				}
				continue;
			}

			// Check if line is indented array item (starts with spaces then "-")
			const indentMatch = line.match(/^(\s+)- (.+)$/);
			if (indentMatch && indentMatch[2] && arrayKey) {
				let value = indentMatch[2].trim();
				// Handle quoted strings - remove outer quotes but preserve content
				if (
					(value.startsWith('"') && value.endsWith('"')) ||
					(value.startsWith("'") && value.endsWith("'"))
				) {
					value = value.slice(1, -1);
					// Unescape escaped quotes
					value = value.replace(/\\"/g, '"').replace(/\\'/g, "'");
				}
				if (!frontmatter[arrayKey]) {
					frontmatter[arrayKey] = [];
				}
				(frontmatter[arrayKey] as string[]).push(value);
				continue;
			}

			// Reset array state when we hit a non-array line
			arrayKey = null;

			// Parse key-value pairs
			const colonIndex = trimmed.indexOf(":");
			if (colonIndex > 0) {
				const key = trimmed.substring(0, colonIndex).trim();
				let value = trimmed.substring(colonIndex + 1).trim();

				// Remove quotes
				value = value.replace(/^["']|["']$/g, "");

				// Check if it's an array start (empty value or [] means array follows)
				if (value === "" || value === "[]") {
					frontmatter[key] = [];
					arrayKey = key;
				} else {
					frontmatter[key] = value;
				}
			}
		}

		return { frontmatter, body: body || "" };
	} catch (error) {
		console.error("Error parsing frontmatter:", error);
		return { frontmatter: null, body: content };
	}
}

/**
 * Convert frontmatter object back to YAML string
 */
export function frontmatterToString(frontmatter: FrontmatterData): string {
	const lines: string[] = [];

	for (const [key, value] of Object.entries(frontmatter)) {
		if (Array.isArray(value)) {
			lines.push(`${key}:`);
			for (const item of value) {
				// Always quote array items to ensure proper YAML parsing
				// Escape any quotes in the value
				const escapedItem = String(item).replace(/"/g, '\\"');
				lines.push(`  - "${escapedItem}"`);
			}
		} else if (typeof value === "string") {
			// Quote if contains special characters or brackets (for Obsidian links)
			const needsQuotes =
				value.includes(":") ||
				value.includes("\n") ||
				value.includes('"') ||
				value.includes("[[") ||
				value.includes("]]");
			lines.push(
				`${key}: ${
					needsQuotes ? `"${value.replace(/"/g, '\\"')}"` : value
				}`
			);
		} else {
			lines.push(`${key}: ${String(value)}`);
		}
	}

	return lines.join("\n");
}

/**
 * Update frontmatter with new data, preserving existing values
 */
export function updateFrontmatter(
	content: string,
	updates: Partial<FrontmatterData>
): string {
	const { frontmatter, body } = parseFrontmatter(content);

	const updatedFrontmatter: FrontmatterData = frontmatter || {};

	// Merge updates
	for (const [key, value] of Object.entries(updates)) {
		if (value !== undefined && value !== null) {
			if (Array.isArray(value)) {
				// Merge arrays, avoiding duplicates
				const existing = (updatedFrontmatter[key] as string[]) || [];
				const merged = [...new Set([...existing, ...value])];
				updatedFrontmatter[key] = merged;
			} else {
				updatedFrontmatter[key] = value;
			}
		}
	}

	const frontmatterStr = frontmatterToString(updatedFrontmatter);
	return `---\n${frontmatterStr}\n---\n${body}`;
}

/**
 * Check if coordinates already exist in frontmatter
 */
export function hasCoordinates(frontmatter: FrontmatterData | null): boolean {
	if (!frontmatter) return false;
	const coords = frontmatter.coordinates;
	return (
		Array.isArray(coords) &&
		coords.length >= 2 &&
		Boolean(coords[0]) &&
		Boolean(coords[1])
	);
}

/**
 * Check if address already exists in frontmatter
 */
export function hasAddress(frontmatter: FrontmatterData | null): boolean {
	if (!frontmatter) return false;
	return Boolean(
		frontmatter.address && String(frontmatter.address).trim().length > 0
	);
}

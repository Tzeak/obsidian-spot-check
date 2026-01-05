import {App, TFile} from "obsidian";

/**
 * Extract tags from the Spot Template note
 */
export async function getTagsFromTemplate(
	app: App,
	templatePath: string
): Promise<string[]> {
	try {
		// Try to find the template file
		const templateFile = app.vault.getAbstractFileByPath(`${templatePath}.md`);
		if (!(templateFile instanceof TFile)) {
			// Try without .md extension
			const altFile = app.vault.getAbstractFileByPath(templatePath);
			if (!(altFile instanceof TFile)) {
				return [];
			}
			return extractTagsFromContent(await app.vault.read(altFile));
		}

		const content = await app.vault.read(templateFile);
		return extractTagsFromContent(content);
	} catch (error) {
		console.error("Error reading template:", error);
		return [];
	}
}

/**
 * Extract tags from markdown content (from frontmatter tags array)
 */
function extractTagsFromContent(content: string): string[] {
	const frontmatterMatch = content.match(/^---\s*\n([\s\S]*?)\n---/);
	if (!frontmatterMatch || !frontmatterMatch[1]) {
		return [];
	}

	const frontmatter = frontmatterMatch[1];
	const tags: string[] = [];
	
	// Look for tags array in YAML
	const tagLines = frontmatter.split("\n");
	let inTagsArray = false;

	for (const line of tagLines) {
		const trimmed = line.trim();
		
		if (trimmed.startsWith("tags:")) {
			inTagsArray = true;
			continue;
		}

		if (inTagsArray) {
			if (trimmed.startsWith("- ")) {
				const tag = trimmed.substring(2).trim();
				if (tag) {
					tags.push(tag);
				}
			} else if (trimmed.length > 0 && !trimmed.startsWith("-")) {
				// End of tags array
				break;
			}
		}
	}

	return tags;
}

/**
 * Suggest tags based on location and existing tags
 * This is a simple heuristic - could be enhanced with LLM
 */
export function suggestTags(
	location: string,
	existingTags: string[],
	templateTags: string[]
): string[] {
	const suggestions: string[] = [];
	const locationLower = location.toLowerCase();

	// Location-based tag suggestions
	if (locationLower.includes("new york") || locationLower.includes("nyc") || locationLower.includes("brooklyn")) {
		if (!existingTags.includes("newyork")) {
			suggestions.push("newyork");
		}
	}
	if (locationLower.includes("oakland")) {
		if (!existingTags.includes("oakland")) {
			suggestions.push("oakland");
		}
	}
	if (locationLower.includes("san francisco") || locationLower.includes("sf")) {
		if (!existingTags.includes("sanfrancisco")) {
			suggestions.push("sanfrancisco");
		}
	}

	// Add common tags from template if not already present
	const commonTags = ["venue", "spot/casual"];
	for (const tag of commonTags) {
		if (templateTags.includes(tag) && !existingTags.includes(tag)) {
			suggestions.push(tag);
		}
	}

	return suggestions;
}


import { App, request, RequestUrlParam, TFile } from "obsidian";

export interface LLMResponse {
	summary: string;
	error?: string;
}

/**
 * Generate a summary using OpenAI API based on backlinks context and venue descriptions
 */
export async function generateSummaryFromBacklinks(
	app: App,
	file: TFile,
	apiKey: string,
	venueDescriptions?: Array<{ url: string; description?: string }>
): Promise<LLMResponse> {
	if (!apiKey || apiKey.trim().length === 0) {
		return { summary: "", error: "OpenAI API key not configured" };
	}

	try {
		// Search for files that link to this file
		const allFiles = app.vault.getMarkdownFiles();
		const backlinkFiles: TFile[] = [];

		// Normalize file identifiers for comparison
		const filePath = file.path;
		const fileName = file.name;
		const fileBasename = file.basename;
		const filePathWithoutExt = file.path.replace(/\.md$/, "");
		const fileNameWithoutExt = file.name.replace(/\.md$/, "");

		for (const otherFile of allFiles) {
			if (otherFile.path === file.path) continue;

			const otherCache = app.metadataCache.getFileCache(otherFile);
			if (!otherCache) continue;

			// Check if this file is linked in the other file
			const links = otherCache.links || [];
			let isLinked = false;

			for (const link of links) {
				const linkPath = link.link;
				// Normalize link path (remove .md extension if present)
				const normalizedLinkPath = linkPath.replace(/\.md$/, "");

				// Check multiple matching strategies
				if (
					linkPath === filePath ||
					linkPath === fileName ||
					linkPath === fileBasename ||
					normalizedLinkPath === filePathWithoutExt ||
					normalizedLinkPath === fileNameWithoutExt ||
					normalizedLinkPath === fileBasename ||
					// Also check if the link path ends with the basename (for nested paths)
					linkPath.endsWith(`/${fileBasename}`) ||
					normalizedLinkPath.endsWith(`/${fileBasename}`)
				) {
					isLinked = true;
					break;
				}
			}

			if (isLinked) {
				backlinkFiles.push(otherFile);
			}
		}

		// Debug logging
		console.log("Linked mentions search:", {
			file: file.basename,
			backlinkFilesFound: backlinkFiles.length,
			backlinkFileNames: backlinkFiles.map((f) => f.basename),
		});

		if (backlinkFiles.length === 0) {
			return { summary: "", error: "No backlinks found" };
		}

		// Collect context from backlinks (first 5 files, up to 2000 chars)
		const contexts: string[] = [];
		let totalChars = 0;
		const maxChars = 2000;

		for (const linkedFile of backlinkFiles.slice(0, 5)) {
			if (totalChars >= maxChars) break;

			const content = await app.vault.read(linkedFile);
			const lines = content.split("\n");

			// Get the actual link text from the metadata cache
			const linkedFileCache = app.metadataCache.getFileCache(linkedFile);
			const linksInFile = linkedFileCache?.links || [];

			// Find the specific link that points to our file
			let targetLink: { link: string; original: string } | null = null;
			for (const link of linksInFile) {
				const linkPath = link.link.replace(/\.md$/, "");
				const filePathNormalized = file.path.replace(/\.md$/, "");
				const fileBasenameNormalized = file.basename;

				if (
					link.link === file.path ||
					link.link === file.name ||
					link.link === file.basename ||
					linkPath === filePathNormalized ||
					linkPath === fileBasenameNormalized ||
					linkPath.endsWith(`/${fileBasenameNormalized}`)
				) {
					targetLink = {
						link: link.link,
						original: link.original || link.link,
					};
					break;
				}
			}

			// Build comprehensive search patterns
			const linkPatterns: string[] = [];

			if (targetLink) {
				// Use the link from metadata cache
				linkPatterns.push(
					`[[${targetLink.link}]]`,
					`[[${targetLink.original}]]`,
					`[[${targetLink.link}|`,
					`[[${targetLink.original}|`
				);

				// Try without .md extension
				const linkWithoutExt = targetLink.link.replace(/\.md$/, "");
				if (linkWithoutExt !== targetLink.link) {
					linkPatterns.push(`[[${linkWithoutExt}]]`);
					linkPatterns.push(`[[${linkWithoutExt}|`);
				}
			}

			// Always add basename and filename patterns as fallback
			linkPatterns.push(
				`[[${file.basename}]]`,
				`[[${file.name}]]`,
				`[[${file.basename}|`,
				`[[${file.name}|`
			);

			// Try without .md extension
			const nameWithoutExt = file.name.replace(/\.md$/, "");
			if (nameWithoutExt !== file.name) {
				linkPatterns.push(`[[${nameWithoutExt}]]`);
				linkPatterns.push(`[[${nameWithoutExt}|`);
			}

			// Search for the link in content
			let foundContext = false;
			for (let i = 0; i < lines.length; i++) {
				const line = lines[i];
				if (!line) continue;

				// Check if any link pattern matches
				const hasLink = linkPatterns.some((pattern) =>
					line.includes(pattern)
				);

				if (hasLink) {
					// Get context around the reference (3 lines before and after)
					const start = Math.max(0, i - 3);
					const end = Math.min(lines.length, i + 4);
					const context = lines.slice(start, end).join("\n");

					if (totalChars + context.length > maxChars) break;

					contexts.push(`From ${linkedFile.basename}:\n${context}`);
					totalChars += context.length;
					foundContext = true;
					break;
				}
			}

			// If we still haven't found context but we know the file is linked,
			// include some context anyway (the metadata cache confirms it's linked)
			if (!foundContext) {
				// The file is definitely linked, so include some context
				// Take first 10 lines as context (or up to maxChars)
				const maxLines = Math.min(10, lines.length);
				const context = lines.slice(0, maxLines).join("\n");
				if (
					totalChars + context.length <= maxChars &&
					context.trim().length > 0
				) {
					contexts.push(
						`From ${linkedFile.basename} (mentioned in this file):\n${context}`
					);
					totalChars += context.length;
					foundContext = true;
				}
			}
		}

		// Debug logging
		console.log("Context collection:", {
			backlinkFilesChecked: backlinkFiles.slice(0, 5).length,
			contextsFound: contexts.length,
			hasVenueDescriptions:
				venueDescriptions && venueDescriptions.length > 0,
		});

		// Allow LLM to run even without linked mentions if we have venue descriptions
		// The venue descriptions from search results provide valuable context
		if (
			contexts.length === 0 &&
			(!venueDescriptions || venueDescriptions.length === 0)
		) {
			return { summary: "", error: "No context found in backlinks" };
		}

		// Add venue descriptions from search results if available
		let venueInfo = "";
		if (venueDescriptions && venueDescriptions.length > 0) {
			const descriptions = venueDescriptions
				.filter((v) => v.description && v.description.trim().length > 0)
				.map((v) => `From ${v.url}: ${v.description}`)
				.join("\n\n");
			if (descriptions) {
				venueInfo = `\n\nAdditional information from search results:\n${descriptions}`;
			}
		}

		// Build prompt based on available context
		let prompt = "";

		if (contexts.length > 0 && venueInfo) {
			// Both linked mentions and venue descriptions
			prompt = `Based on the following context where "${
				file.basename
			}" is mentioned and the additional information provided, generate a brief, natural summary (2-3 sentences) about this location, in the third person like an encyclopedia entry. Be concise and conversational.

Context from linked mentions:
${contexts.join("\n\n")}${venueInfo}

Summary:`;
		} else if (contexts.length > 0) {
			// Only linked mentions
			prompt = `Based on the following context where "${
				file.basename
			}" is mentioned, generate a brief, natural summary (2-3 sentences) about this location, in the third person like an encyclopedia entry. Be concise and conversational.

Context from linked mentions:
${contexts.join("\n\n")}

Summary:`;
		} else if (venueInfo) {
			// Only venue descriptions (no linked mentions)
			prompt = `Based on the following information about "${file.basename}", generate a brief, natural summary (2-3 sentences) about this location, in the third person like an encyclopedia entry. Be concise and conversational.

Information from search results:${venueInfo}

Summary:`;
		} else {
			// Fallback (shouldn't happen due to check above)
			return { summary: "", error: "No context available" };
		}

		// Call OpenAI API using Obsidian's request API
		const requestParams: RequestUrlParam = {
			url: "https://api.openai.com/v1/chat/completions",
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				Authorization: `Bearer ${apiKey}`,
			},
			body: JSON.stringify({
				model: "gpt-3.5-turbo",
				messages: [
					{
						role: "user",
						content: prompt,
					},
				],
				max_tokens: 150,
				temperature: 0.7,
			}),
		};

		const response = await request(requestParams);
		const data = JSON.parse(response);

		if (data.error) {
			throw new Error(data.error.message || "OpenAI API error");
		}

		const summary = data.choices?.[0]?.message?.content?.trim() || "";

		return { summary };
	} catch (error) {
		console.error("LLM summary generation error:", error);
		return {
			summary: "",
			error: error instanceof Error ? error.message : "Unknown error",
		};
	}
}

import {App, request, RequestUrlParam, TFile} from "obsidian";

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
		return {summary: "", error: "OpenAI API key not configured"};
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
			backlinkFileNames: backlinkFiles.map(f => f.basename),
		});

		if (backlinkFiles.length === 0) {
			return {summary: "", error: "No backlinks found"};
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
					targetLink = { link: link.link, original: link.original || link.link };
					break;
				}
			}
			
			// If we found the link in metadata, search for it in content
			if (targetLink) {
				// Build search patterns from the actual link
				const linkPatterns = [
					`[[${targetLink.link}]]`,
					`[[${targetLink.original}]]`,
					`[[${file.basename}]]`,
					`[[${file.name}]]`,
					`[[${file.basename}|`,
					`[[${file.name}|`,
					`[[${targetLink.link}|`,
				];
				
				// Also try without .md extension
				const linkWithoutExt = targetLink.link.replace(/\.md$/, "");
				if (linkWithoutExt !== targetLink.link) {
					linkPatterns.push(`[[${linkWithoutExt}]]`);
					linkPatterns.push(`[[${linkWithoutExt}|`);
				}
				
				for (let i = 0; i < lines.length; i++) {
					const line = lines[i];
					if (!line) continue;
					
					// Check if any link pattern matches
					const hasLink = linkPatterns.some(pattern => line.includes(pattern));
					
					if (hasLink) {
						// Get context around the reference (3 lines before and after)
						const start = Math.max(0, i - 3);
						const end = Math.min(lines.length, i + 4);
						const context = lines.slice(start, end).join("\n");
						
						if (totalChars + context.length > maxChars) break;
						
						contexts.push(`From ${linkedFile.basename}:\n${context}`);
						totalChars += context.length;
						break;
					}
				}
			} else {
				// Fallback: if we can't find the exact link, try searching for the basename
				// This handles cases where the metadata might not have the exact link format
				for (let i = 0; i < lines.length; i++) {
					const line = lines[i];
					if (!line) continue;
					
					// Look for any mention of the file basename in a link
					if (line.includes(`[[${file.basename}`) || line.includes(`[[${file.name}`)) {
						const start = Math.max(0, i - 3);
						const end = Math.min(lines.length, i + 4);
						const context = lines.slice(start, end).join("\n");
						
						if (totalChars + context.length > maxChars) break;
						
						contexts.push(`From ${linkedFile.basename}:\n${context}`);
						totalChars += context.length;
						break;
					}
				}
			}
		}

		// Debug logging
		console.log("Context collection:", {
			backlinkFilesChecked: backlinkFiles.slice(0, 5).length,
			contextsFound: contexts.length,
		});

		if (contexts.length === 0) {
			return {summary: "", error: "No context found in backlinks"};
		}

		// Add venue descriptions from search results if available
		let venueInfo = "";
		if (venueDescriptions && venueDescriptions.length > 0) {
			const descriptions = venueDescriptions
				.filter(v => v.description && v.description.trim().length > 0)
				.map(v => `From ${v.url}: ${v.description}`)
				.join("\n\n");
			if (descriptions) {
				venueInfo = `\n\nAdditional information from search results:\n${descriptions}`;
			}
		}

		const prompt = `Based on the following context where "${file.basename}" is mentioned${venueInfo ? " and the additional information provided" : ""}, generate a brief, natural summary (2-3 sentences) about this location. Write it as if you're a friend sharing thoughts about the place. Be concise and conversational.

Context from linked mentions:
${contexts.join("\n\n")}${venueInfo}

Summary:`;

		// Call OpenAI API using Obsidian's request API
		const requestParams: RequestUrlParam = {
			url: "https://api.openai.com/v1/chat/completions",
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				"Authorization": `Bearer ${apiKey}`,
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

		return {summary};
	} catch (error) {
		console.error("LLM summary generation error:", error);
		return {
			summary: "",
			error: error instanceof Error ? error.message : "Unknown error",
		};
	}
}


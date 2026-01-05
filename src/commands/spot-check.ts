import { App, Editor, MarkdownView, Notice, TFile } from "obsidian";
import { SpotCheckSettings } from "../settings";
import {
	geocodeLocation,
	geocodeLocationCustom,
	GeocodingResult,
} from "../utils/geocoding";
import {
	parseFrontmatter,
	updateFrontmatter,
	hasCoordinates,
	hasAddress,
	FrontmatterData,
} from "../utils/frontmatter";
import { generateSummaryFromBacklinks } from "../utils/llm";
import { getTagsFromTemplate, suggestTags } from "../utils/tags";
import {
	findSocialLinks,
	extractLinksFromNominatim,
	categorizeUrl,
} from "../utils/socials";

export async function performSpotCheck(
	app: App,
	settings: SpotCheckSettings,
	editor?: Editor,
	view?: MarkdownView
): Promise<void> {
	const activeView = view || app.workspace.getActiveViewOfType(MarkdownView);
	if (!activeView) {
		new Notice("Please open a note to perform spot check");
		return;
	}

	const file = activeView.file;
	if (!file) {
		new Notice("No file found");
		return;
	}

	const content = await app.vault.read(file);

	// Parse frontmatter
	const { frontmatter, body } = parseFrontmatter(content);

	// Debug logging
	console.log("Spot Check Debug:", {
		file: file.name,
		hasFrontmatter: !!frontmatter,
		frontmatterKeys: frontmatter ? Object.keys(frontmatter) : [],
		location: frontmatter?.location,
	});

	const location = frontmatter?.location as string | undefined;

	if (!location) {
		new Notice(
			`No location found in frontmatter. Found keys: ${
				frontmatter ? Object.keys(frontmatter).join(", ") : "none"
			}`
		);
		return;
	}

	// Use file title (basename) combined with location for more accurate geocoding
	const fileTitle = file.basename;
	const combinedQuery = `${fileTitle}, ${location}`;

	new Notice(`Looking up location: ${combinedQuery}...`);

	// Geocode location - try combined query first, fallback to location only
	let geocodingResult: GeocodingResult | null = null;

	if (settings.geocodingService === "nominatim") {
		// Try combined query first (more specific)
		geocodingResult = await geocodeLocation(combinedQuery);
		// If that fails, try location only as fallback
		if (!geocodingResult) {
			new Notice(`Trying fallback search for: ${location}...`);
			geocodingResult = await geocodeLocation(location);
		}
	} else if (
		settings.geocodingService === "custom" &&
		settings.customGeocodingUrl
	) {
		// Try combined query first
		geocodingResult = await geocodeLocationCustom(
			combinedQuery,
			settings.customGeocodingUrl
		);
		// If that fails, try location only as fallback
		if (!geocodingResult) {
			geocodingResult = await geocodeLocationCustom(
				location,
				settings.customGeocodingUrl
			);
		}
	}

	if (!geocodingResult) {
		new Notice(
			`Could not find coordinates for: ${combinedQuery} or ${location}`
		);
		return;
	}

	// Prepare updates
	const updates: Partial<FrontmatterData> = {};

	// Add coordinates if missing
	if (!hasCoordinates(frontmatter)) {
		updates.coordinates = [
			geocodingResult.latitude,
			geocodingResult.longitude,
		];
	}

	// Add address if missing
	if (!hasAddress(frontmatter)) {
		updates.address = geocodingResult.address;
	}

	// Find and add social/website links
	const existingSocials = (frontmatter?.socials as string[]) || [];
	const foundLinks: Array<{ url: string; description?: string }> = [];

	// First, try to extract links from Nominatim result if available
	if (geocodingResult.rawResult) {
		const nominatimLinks = extractLinksFromNominatim(
			geocodingResult.rawResult
		);
		// Convert to LinkWithDescription format
		foundLinks.push(...nominatimLinks.map((url) => ({ url })));
	}

	// If no links found from Nominatim, search for them
	if (foundLinks.length === 0) {
		new Notice("Searching for website and social links...");
		const searchedLinks = await findSocialLinks(fileTitle, location);
		foundLinks.push(...searchedLinks);
	}

	// Categorize links into instagram, yelp, website, and socials
	if (foundLinks.length > 0) {
		let instagramUrl: string | null = null;
		let yelpUrl: string | null = null;
		let websiteUrl: string | null = null;
		const otherSocials: string[] = [...existingSocials];

		for (const link of foundLinks) {
			if (!link || !link.url || link.url.trim().length === 0) continue;

			const categorized = categorizeUrl(link.url);

			// Only set if not already set in frontmatter
			if (categorized.type === "instagram" && !frontmatter?.instagram) {
				instagramUrl = categorized.url;
			} else if (categorized.type === "yelp" && !frontmatter?.yelp) {
				yelpUrl = categorized.url;
			} else if (
				categorized.type === "website" &&
				!frontmatter?.website
			) {
				websiteUrl = categorized.url;
			} else if (categorized.type === "social") {
				// Add to socials if not already present
				if (!otherSocials.includes(categorized.url)) {
					otherSocials.push(categorized.url);
				}
			}
		}

		// Update frontmatter with categorized links
		if (instagramUrl) {
			updates.instagram = instagramUrl;
		}
		if (yelpUrl) {
			updates.yelp = yelpUrl;
		}
		if (websiteUrl) {
			updates.website = websiteUrl;
		}
		// Remove empty strings and invalid entries from socials
		const filteredSocials = otherSocials.filter(
			(s) => s && 
			       typeof s === "string" && 
			       s.trim().length > 0 && 
			       s.trim() !== "[" && 
			       s.trim() !== "\"" && 
			       s.trim() !== "]" &&
			       s.trim() !== "\\\"" &&
			       (s.startsWith("http://") || s.startsWith("https://"))
		);
		if (filteredSocials.length > 0) {
			updates.socials = filteredSocials;
		}
	}

	// Get tags from template and suggest new ones
	const templateTags = await getTagsFromTemplate(
		app,
		settings.spotTemplatePath
	);
	const existingTags = (frontmatter?.tags as string[]) || [];
	const suggestedTags = suggestTags(location, existingTags, templateTags);

	if (suggestedTags.length > 0) {
		updates.tags = suggestedTags;
	}

	// Generate LLM summary if enabled
	let summaryUpdate: string | null = null;
	if (settings.enableLLMSummary && settings.openaiApiKey) {
		// Collect descriptions from found links for LLM context
		const linkDescriptions = foundLinks
			.filter(
				(link) => link.description && link.description.trim().length > 0
			)
			.map((link) => ({ url: link.url, description: link.description }));

		const llmResult = await generateSummaryFromBacklinks(
			app,
			file,
			settings.openaiApiKey,
			linkDescriptions
		);

		if (llmResult.summary && !llmResult.error) {
			summaryUpdate = llmResult.summary;
		} else if (llmResult.error) {
			if (
				llmResult.error === "No backlinks found" ||
				llmResult.error === "No context found in backlinks"
			) {
				new Notice(
					"No linked mentions found. Skipping LLM summary generation."
				);
			} else {
				new Notice(`LLM summary generation failed: ${llmResult.error}`);
				console.warn("LLM summary generation failed:", llmResult.error);
			}
		}
	}

	// Update the file
	let updatedContent = updateFrontmatter(content, updates);

	// Add or update summary in body if LLM summary was generated
	if (summaryUpdate) {
		// Format summary as abstract callout (matching Spot Template format)
		// Split summary into lines and prefix each with "> "
		const summaryLines = summaryUpdate
			.split("\n")
			.map((line) => `> ${line.trim()}`)
			.filter((line) => line !== ">");
		const summaryBlock = `> [!abstract]- A Summary from Sam\n${summaryLines.join(
			"\n"
		)}`;

		// Check if summary block already exists (multiline regex)
		const summaryRegex =
			/> \[!abstract\]- A Summary from Sam\s*\n(?:> .*\n?)*/;

		if (summaryRegex.test(updatedContent)) {
			// Replace existing summary
			updatedContent = updatedContent.replace(summaryRegex, summaryBlock);
		} else {
			// Add summary at the beginning of body (after frontmatter)
			const frontmatterMatch = updatedContent.match(
				/^---\s*\n[\s\S]*?\n---\s*\n/
			);
			if (frontmatterMatch) {
				updatedContent = updatedContent.replace(
					/(---\s*\n[\s\S]*?\n---\s*\n)/,
					`$1${summaryBlock}\n\n`
				);
			} else {
				updatedContent = `${summaryBlock}\n\n${updatedContent}`;
			}
		}
	}

	// Write updated content
	await app.vault.modify(file, updatedContent);

	// Show success message
	const updatesList: string[] = [];
	if (updates.coordinates) updatesList.push("coordinates");
	if (updates.address) updatesList.push("address");
	if (updates.instagram) updatesList.push("Instagram");
	if (updates.yelp) updatesList.push("Yelp");
	if (updates.website) updatesList.push("website");
	if (updates.socials) updatesList.push("social links");
	if (updates.tags) updatesList.push("tags");
	if (summaryUpdate) updatesList.push("summary");

	new Notice(`Spot check complete! Added: ${updatesList.join(", ")}`);
}

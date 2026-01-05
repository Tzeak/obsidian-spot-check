import {App, PluginSettingTab, Setting} from "obsidian";
import SpotCheckPlugin from "./main";

export interface SpotCheckSettings {
	openaiApiKey: string;
	enableLLMSummary: boolean;
	spotTemplatePath: string;
	geocodingService: "nominatim" | "custom";
	customGeocodingUrl: string;
}

export const DEFAULT_SETTINGS: SpotCheckSettings = {
	openaiApiKey: "",
	enableLLMSummary: false,
	spotTemplatePath: "Spot Template",
	geocodingService: "nominatim",
	customGeocodingUrl: "",
};

export class SpotCheckSettingTab extends PluginSettingTab {
	plugin: SpotCheckPlugin;

	constructor(app: App, plugin: SpotCheckPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display(): void {
		const {containerEl} = this;

		containerEl.empty();
		containerEl.createEl("h2", {text: "Spot Check Settings"});

		new Setting(containerEl)
			.setName("OpenAI API Key")
			.setDesc("Optional: API key for generating summaries from backlinks. Leave empty to disable LLM features.")
			.addText(text => {
				text.setPlaceholder("sk-...")
					.setValue(this.plugin.settings.openaiApiKey)
					.inputEl.type = "password";
				text.onChange(async (value) => {
					this.plugin.settings.openaiApiKey = value;
					this.plugin.settings.enableLLMSummary = value.length > 0;
					await this.plugin.saveSettings();
				});
			});

		new Setting(containerEl)
			.setName("Enable LLM Summary")
			.setDesc("Generate summaries from backlinks using OpenAI (requires API key)")
			.addToggle(toggle => toggle
				.setValue(this.plugin.settings.enableLLMSummary)
				.onChange(async (value) => {
					this.plugin.settings.enableLLMSummary = value;
					await this.plugin.saveSettings();
				}));

		new Setting(containerEl)
			.setName("Spot Template Path")
			.setDesc("Path to the note containing the Spot Template (used for tag suggestions)")
			.addText(text => text
				.setPlaceholder("Spot Template")
				.setValue(this.plugin.settings.spotTemplatePath)
				.onChange(async (value) => {
					this.plugin.settings.spotTemplatePath = value;
					await this.plugin.saveSettings();
				}));

		new Setting(containerEl)
			.setName("Geocoding Service")
			.setDesc("Service to use for location lookups")
			.addDropdown(dropdown => dropdown
				.addOption("nominatim", "Nominatim (OpenStreetMap)")
				.addOption("custom", "Custom URL")
				.setValue(this.plugin.settings.geocodingService)
				.onChange(async (value) => {
					this.plugin.settings.geocodingService = value as "nominatim" | "custom";
					await this.plugin.saveSettings();
					this.display(); // Refresh to show/hide custom URL setting
				}));

		if (this.plugin.settings.geocodingService === "custom") {
			new Setting(containerEl)
				.setName("Custom Geocoding URL")
				.setDesc("URL endpoint for custom geocoding service")
				.addText(text => text
					.setPlaceholder("https://api.example.com/geocode")
					.setValue(this.plugin.settings.customGeocodingUrl)
					.onChange(async (value) => {
						this.plugin.settings.customGeocodingUrl = value;
						await this.plugin.saveSettings();
					}));
		}
	}
}

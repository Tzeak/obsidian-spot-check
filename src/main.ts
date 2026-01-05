import {Editor, MarkdownView, Plugin} from "obsidian";
import {DEFAULT_SETTINGS, SpotCheckSettings, SpotCheckSettingTab} from "./settings";
import {performSpotCheck} from "./commands/spot-check";

export default class SpotCheckPlugin extends Plugin {
	settings: SpotCheckSettings;

	async onload() {
		await this.loadSettings();

		// Add command to perform spot check (works from command palette)
		this.addCommand({
			id: "spot-check",
			name: "Spot check: Look up location details",
			callback: async () => {
				await performSpotCheck(this.app, this.settings);
			},
		});

		// Also add editor command for convenience
		this.addCommand({
			id: "spot-check-editor",
			name: "Spot check: Look up location details (editor)",
			editorCallback: async (editor: Editor, view: MarkdownView) => {
				await performSpotCheck(this.app, this.settings, editor, view);
			},
		});

		// Add settings tab
		this.addSettingTab(new SpotCheckSettingTab(this.app, this));
	}

	onunload() {
	}

	async loadSettings() {
		this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData() as Partial<SpotCheckSettings>);
	}

	async saveSettings() {
		await this.saveData(this.settings);
	}
}

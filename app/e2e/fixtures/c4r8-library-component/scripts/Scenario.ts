import { ScenarioBehaviour, SceneSerializer } from "WebEngineTS";

/** Scene the editor saves, relative to assets/. */
const SCENE = "scenes/main.scene.json";

export default class Scenario extends ScenarioBehaviour {

    override async awake(): Promise<void> {
        const blob = await this.context.assets.getAsset(SCENE);
        SceneSerializer.deserializeScene(JSON.parse(await blob.text()));
    }
}

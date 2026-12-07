import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
    signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
    type Component as EngineComponent,
    GameObject,
    MissingComponent,
    Quaternion,
    TypeRegistry,
    Vector3,
} from 'WebEngineTS';
import { SelectionService } from '../../services/selection.service';
import { SceneService } from '../../services/scene.service';
import { ComponentRegistryService } from '../../services/component-registry.service';
import { HistoryService } from '../../services/history.service';
import { CommandsService } from '../../services/commands.service';
import { LibraryService, type LibraryEntry } from '../../services/library.service';
import { ComponentSectionComponent } from './component-section.component';
import { IconComponent } from '../../icon.component';
import { I18nService } from '../../i18n/i18n.service';
import { TPipe } from '../../i18n/t.pipe';

interface EulerDeg { x: number; y: number; z: number; }

@Component({
    selector: 'app-inspector',
    standalone: true,
    imports: [FormsModule, ComponentSectionComponent, IconComponent, TPipe],
    changeDetection: ChangeDetectionStrategy.OnPush,
    template: `
        @if (!go()) {
            <div class="insp-empty">{{ 'insp.empty' | t }}</div>
        } @else if (multi()) {
            <div class="insp-multi">
                <strong>{{ multiLabel() }}</strong>
                <div class="hint">{{ 'insp.multiHint' | t }}</div>
            </div>
        } @else {
            <!-- Head: enable · icon · name · static -->
            <div class="insp-head">
                <div class="enable" [class.on]="go()!.activeSelf" [title]="'insp.active' | t"
                    (click)="onToggleActive()"></div>
                <div class="ico">
                    <wets-icon name="gameobject"></wets-icon>
                </div>
                <input class="name-input"
                    [ngModel]="go()!.name"
                    (ngModelChange)="onRename($event)"
                    spellcheck="false">
                <span class="dim" style="font-size: 10px; color: var(--fg-2);">{{ 'insp.static' | t }}</span>
            </div>

            <!-- Meta row: Tag · Layer (placeholders for now) -->
            <div class="insp-meta">
                <span>{{ 'insp.tag' | t }}</span>
                <div class="pill">{{ go()!.name }} <span>▾</span></div>
                <span>{{ 'insp.layer' | t }}</span>
                <div class="pill">{{ 'insp.default' | t }} <span>▾</span></div>
            </div>

            <div class="insp-body">
                <!-- Transform — first, hand-rolled so position/rotation/scale stay grouped -->
                <div class="comp">
                    <div class="comp-head">
                        <span class="caret open">
                            <wets-icon name="caret-r"></wets-icon>
                        </span>
                        <span class="enable-cb on"></span>
                        <span class="ico">
                            <wets-icon name="transform"></wets-icon>
                        </span>
                        <span class="title">Transform</span>
                        <div class="actions">
                            <span class="a-btn" [title]="'insp.reset' | t">
                                <wets-icon name="reset"></wets-icon>
                            </span>
                            <span class="a-btn">
                                <wets-icon name="more"></wets-icon>
                            </span>
                        </div>
                    </div>
                    <div class="comp-body">
                        <div class="field">
                            <label>{{ 'insp.position' | t }}</label>
                            <div class="vec n3">
                                <span class="axis x">X</span>
                                <div class="wrap">
                                    <input class="in num" type="number" step="0.1"
                                        [ngModel]="pos().x" (ngModelChange)="onPos('x', $event)">
                                </div>
                                <span class="axis y">Y</span>
                                <div class="wrap">
                                    <input class="in num" type="number" step="0.1"
                                        [ngModel]="pos().y" (ngModelChange)="onPos('y', $event)">
                                </div>
                                <span class="axis z">Z</span>
                                <div class="wrap">
                                    <input class="in num" type="number" step="0.1"
                                        [ngModel]="pos().z" (ngModelChange)="onPos('z', $event)">
                                </div>
                            </div>
                        </div>

                        <div class="field">
                            <label>{{ 'insp.rotation' | t }}</label>
                            <div class="vec n3">
                                <span class="axis x">X</span>
                                <div class="wrap">
                                    <input class="in num" type="number" step="1"
                                        [ngModel]="rot().x" (ngModelChange)="onRot('x', $event)">
                                </div>
                                <span class="axis y">Y</span>
                                <div class="wrap">
                                    <input class="in num" type="number" step="1"
                                        [ngModel]="rot().y" (ngModelChange)="onRot('y', $event)">
                                </div>
                                <span class="axis z">Z</span>
                                <div class="wrap">
                                    <input class="in num" type="number" step="1"
                                        [ngModel]="rot().z" (ngModelChange)="onRot('z', $event)">
                                </div>
                            </div>
                        </div>

                        <div class="field">
                            <label>{{ 'insp.scale' | t }}</label>
                            <div class="vec n3">
                                <span class="axis x">X</span>
                                <div class="wrap">
                                    <input class="in num" type="number" step="0.1"
                                        [ngModel]="scl().x" (ngModelChange)="onScl('x', $event)">
                                </div>
                                <span class="axis y">Y</span>
                                <div class="wrap">
                                    <input class="in num" type="number" step="0.1"
                                        [ngModel]="scl().y" (ngModelChange)="onScl('y', $event)">
                                </div>
                                <span class="axis z">Z</span>
                                <div class="wrap">
                                    <input class="in num" type="number" step="0.1"
                                        [ngModel]="scl().z" (ngModelChange)="onScl('z', $event)">
                                </div>
                            </div>
                        </div>
                    </div>
                </div>

                <!-- @Serializable components -->
                @for (comp of components(); track $index) {
                    <app-component-section [component]="comp"></app-component-section>
                }

                <!-- Add Component dock -->
                <div class="add-comp-wrap">
                    @if (!addOpen()) {
                        <button class="add-comp" (click)="addOpen.set(true)">
                            <wets-icon name="plus"></wets-icon>
                            <span>{{ 'insp.addComponent' | t }}</span>
                        </button>
                    } @else {
                        <div class="add-menu">
                            <input
                                type="text"
                                [placeholder]="'insp.searchComponents' | t"
                                [ngModel]="addFilter()"
                                (ngModelChange)="addFilter.set($event)"
                                (keydown.escape)="addOpen.set(false)"
                                autofocus
                            >
                            <ul class="add-list">
                                @for (c of filteredComponents(); track c.name) {
                                    <li [class.held]="isHeld(c)"
                                        [title]="isHeld(c) ? ('insp.held' | t) : ''"
                                        (click)="onAddComponent(c)">{{ c.name }}</li>
                                }
                                @if (libraryOffered().length > 0) {
                                    <li class="lib-head"
                                        style="cursor: default; color: var(--fg-3); font-size: 10px; text-transform: uppercase; letter-spacing: 0.5px; border-top: 1px solid var(--line);">
                                        {{ 'insp.library' | t }}</li>
                                    @for (entry of libraryOffered(); track entry.name) {
                                        <li (click)="onAddLibrary(entry)">{{ entry.name }}</li>
                                    }
                                }
                                @if (filteredComponents().length === 0 && libraryOffered().length === 0) {
                                    <li class="empty-hint">{{ 'insp.noMatch' | t }}</li>
                                }
                            </ul>
                            <button class="cancel" (click)="addOpen.set(false)">{{ 'dialog.cancel' | t }}</button>
                        </div>
                    }
                </div>
            </div>
        }
    `,
})
export class InspectorComponent {

    private readonly _selection = inject(SelectionService);
    private readonly _scene = inject(SceneService);

    /** Public accessor used by the template's multi-select banner. */
    public readonly selection = this._selection;

    public readonly go = computed<GameObject | null>(() => {
        this._selection.revision();
        return this._selection.selected();
    });

    /** True when more than one GameObject is selected. */
    public readonly multi = computed<boolean>(() => this._selection.count() > 1);

    private readonly _i18n = inject(I18nService);
    public readonly multiLabel = computed(() => this._i18n.tp('insp.multi', this._selection.count()));

    /**
     * The last typed rotation, kept so a typed value (e.g. Y=270) reads back as
     * typed even when its canonical Euler form (quaternion round-trip) differs
     * (AC-32, inspector). `q` is what was written; the draft is valid only
     * while the object is the same and its rotation still equals `q`. Any
     * outside change (gizmo drag, undo) moves the quaternion and the fields
     * fall back to the canonical value.
     */
    private _typed: { go: GameObject; e: EulerDeg; q: Quaternion } | null = null;
    private readonly _typedRev = signal(0);

    // pos / rot / scl read the transform through plain getters, so nothing tells
    // them it changed: `go()` returns the same object on a revision bump, and a
    // computed whose input has not changed is not recomputed. They depend on the
    // revision themselves, which is what makes a gizmo drag show up here.
    public readonly pos = computed(() => {
        this._selection.revision();
        const g = this.go();
        return g
            ? { x: g.transform.localPosition.x, y: g.transform.localPosition.y, z: g.transform.localPosition.z }
            : { x: 0, y: 0, z: 0 };
    });

    public readonly rot = computed<EulerDeg>(() => {
        this._selection.revision();
        this._typedRev();
        const g = this.go();
        if (!g) return { x: 0, y: 0, z: 0 };
        const typed = this._typed;
        if (typed && typed.go === g
            && Math.abs(Quaternion.dot(typed.q, g.transform.localRotation)) > 1 - 1e-9) {
            return typed.e;
        }
        return InspectorComponent._quatToEulerDeg(g.transform.localRotation);
    });

    public readonly scl = computed(() => {
        this._selection.revision();
        const g = this.go();
        return g
            ? { x: g.transform.localScale.x, y: g.transform.localScale.y, z: g.transform.localScale.z }
            : { x: 1, y: 1, z: 1 };
    });

    public readonly components = computed<object[]>(() => {
        const g = this.go();
        if (!g) return [];
        this._selection.revision();
        const raw = (g as unknown as { _components: object[] })._components;
        // A placeholder names a class the registry has no entry for, which is
        // why it carries its original type name — it is shown, not filtered.
        return raw.filter(c => c instanceof MissingComponent || TypeRegistry.getTypeName(c) !== null);
    });

    public onToggleActive(): void {
        const g = this.go();
        if (!g) return;
        this._history.record('Toggle Active', () => {
            g.setActive(!g.activeSelf);
            this._scene.notify();
        });
    }

    public onRename(name: string): void {
        const g = this.go();
        if (!g) return;
        this._history.record('Rename', () => {
            g.name = name;
            this._scene.notify();
        });
    }

    public onPos(axis: 'x' | 'y' | 'z', value: number): void {
        const g = this.go();
        if (!g) return;
        this._history.record('Edit Position', () => {
            const p = g.transform.localPosition;
            g.transform.localPosition = new Vector3(
                axis === 'x' ? value : p.x,
                axis === 'y' ? value : p.y,
                axis === 'z' ? value : p.z,
            );
            this._selection.notifyChanged();
        });
    }

    public onRot(axis: 'x' | 'y' | 'z', value: number): void {
        const g = this.go();
        if (!g) return;
        // A half-cleared number input sends null; there is nothing to apply.
        if (value == null || !Number.isFinite(value)) return;
        const cur = this.rot();
        const e: EulerDeg = {
            x: axis === 'x' ? value : cur.x,
            y: axis === 'y' ? value : cur.y,
            z: axis === 'z' ? value : cur.z,
        };
        // Remember exactly what was typed (AC-32): the quaternion round-trip can
        // canonicalise Y=270 to -90, but the field must read the typed value.
        const q = InspectorComponent._eulerDegToQuat(e);
        this._typed = { go: g, e, q };
        this._typedRev.update(n => n + 1);
        this._history.record('Edit Rotation', () => {
            g.transform.localRotation = q;
            this._selection.notifyChanged();
        });
    }

    public onScl(axis: 'x' | 'y' | 'z', value: number): void {
        const g = this.go();
        if (!g) return;
        this._history.record('Edit Scale', () => {
            const s = g.transform.localScale;
            g.transform.localScale = new Vector3(
                axis === 'x' ? value : s.x,
                axis === 'y' ? value : s.y,
                axis === 'z' ? value : s.z,
            );
            this._selection.notifyChanged();
        });
    }

    // ── Add Component menu ──────────────────────────────────────────

    private readonly _componentRegistry = inject(ComponentRegistryService);
    private readonly _history = inject(HistoryService);
    private readonly _library = inject(LibraryService);
    private readonly _commands = inject(CommandsService);

    public readonly addOpen = signal(false);
    public readonly addFilter = signal('');

    /** Library behaviours not installed yet — the Library section (C4.4). */
    public readonly libraryOffered = computed(() => this._library.offered(this.addFilter()));

    public readonly filteredComponents = computed(() => {
        const q = this.addFilter().toLowerCase().trim();
        // What the Library section offers is not offered twice under Scripts.
        const inLibrary = this._library.offeredNames(this.addFilter());
        const all = this._componentRegistry.all().filter(c => !inLibrary.has(c.name));
        if (!q) return all;
        return all.filter(c => c.name.toLowerCase().includes(q));
    });

    /**
     * Whether the picker must show `entry` as a one-per-object type this object
     * already holds — Unity greys those out, and here the add has been a silent
     * no-op with a console warning since M0.2b.
     *
     * `Component.allowsMultiple` is the type's side of the rule (public since
     * M0.2g) and `GameObject.hasComponent` the object's, which also knows the
     * Transform — the one component that is never in the component list.
     */
    public isHeld(entry: { name: string; ctor: new (...args: any[]) => unknown }): boolean {
        const g = this.go();
        if (!g) return false;
        // `EngineComponent` aliased: `Component` here is Angular's decorator.
        const ctor = entry.ctor as unknown as typeof EngineComponent;
        if (ctor.allowsMultiple !== false) return false;
        return g.hasComponent(entry.ctor as any);
    }

    public onAddComponent(entry: { name: string; ctor: new (...args: any[]) => unknown }): void {
        const g = this.go();
        if (!g) return;
        // Offered greyed out and refused once more here: a one-per-object type
        // the object holds is not added, so the click must not record a history
        // step either.
        if (this.isHeld(entry)) return;
        this._history.record(`Add ${entry.name}`, () => {
            g.addComponent(entry.ctor as any);
            this._selection.notifyChanged();
        });
        this.addOpen.set(false);
        this.addFilter.set('');
    }

    /** Add from the Library: copy the source in, reload, attach (async). */
    public onAddLibrary(entry: LibraryEntry): void {
        this.addOpen.set(false);
        this.addFilter.set('');
        this._commands.addLibrary(entry);
    }

    // ── Quaternion ↔ Euler (YXZ order, degrees) ──────────────────

    private static _quatToEulerDeg(q: Quaternion): EulerDeg {
        const { x, y, z, w } = q;
        const sinP = 2 * (w * x - y * z);
        const cp = Math.min(Math.max(sinP, -1), 1);
        const ex = Math.asin(cp);
        let ey: number, ez: number;
        if (Math.abs(sinP) < 0.99999) {
            ey = Math.atan2(2 * (w * y + x * z), 1 - 2 * (x * x + y * y));
            ez = Math.atan2(2 * (w * z + x * y), 1 - 2 * (x * x + z * z));
        } else {
            ey = Math.atan2(-2 * (x * z - w * y), 1 - 2 * (y * y + z * z));
            ez = 0;
        }
        const k = 180 / Math.PI;
        return {
            x: +(ex * k).toFixed(3),
            y: +(ey * k).toFixed(3),
            z: +(ez * k).toFixed(3),
        };
    }

    private static _eulerDegToQuat(e: EulerDeg): Quaternion {
        const k = Math.PI / 180;
        const ex = e.x * k, ey = e.y * k, ez = e.z * k;
        const cx = Math.cos(ex * 0.5), sx = Math.sin(ex * 0.5);
        const cy = Math.cos(ey * 0.5), sy = Math.sin(ey * 0.5);
        const cz = Math.cos(ez * 0.5), sz = Math.sin(ez * 0.5);
        return new Quaternion(
            sx * cy * cz + cx * sy * sz,
            cx * sy * cz - sx * cy * sz,
            cx * cy * sz - sx * sy * cz,
            cx * cy * cz + sx * sy * sz,
        );
    }
}

import Meta from 'gi://Meta';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';

const PRIMARY_WS_INDEX = 0;

export default class AppSpacesExtension extends Extension {
    enable() {
        this._tracked = new Map();
        this._bypassSlide = false;
        this._installSlideBypass();
        this._sizeChangeId = global.window_manager.connect(
            'size-change',
            this._onSizeChange.bind(this)
        );
    }

    disable() {
        if (this._sizeChangeId) {
            global.window_manager.disconnect(this._sizeChangeId);
            this._sizeChangeId = 0;
        }
        this._uninstallSlideBypass();
        for (const [win, data] of this._tracked) {
            try { win.disconnect(data.unmanagedId); } catch (_) {}
        }
        this._tracked.clear();
        this._tracked = null;
    }

    _installSlideBypass() {
        const wa = Main.wm?._workspaceAnimation;
        if (!wa || typeof wa.animateSwitch !== 'function') return;

        this._origAnimateSwitch = wa.animateSwitch;
        wa.animateSwitch = (from, to, direction, onComplete) => {
            if (this._bypassSlide) {
                this._bypassSlide = false;
                onComplete();
                return;
            }
            return this._origAnimateSwitch.call(wa, from, to, direction, onComplete);
        };
    }

    _uninstallSlideBypass() {
        if (!this._origAnimateSwitch) return;
        const wa = Main.wm?._workspaceAnimation;
        if (wa) wa.animateSwitch = this._origAnimateSwitch;
        this._origAnimateSwitch = null;
    }

    _onSizeChange(_wm, actor, change) {
        if (!actor) return;
        const win = actor.get_meta_window();
        if (!win || win.get_window_type() !== Meta.WindowType.NORMAL)
            return;

        switch (change) {
            case Meta.SizeChange.MAXIMIZE:
            case Meta.SizeChange.FULLSCREEN:
                this._onEnter(win);
                break;
            case Meta.SizeChange.UNMAXIMIZE:
            case Meta.SizeChange.UNFULLSCREEN:
                this._onExit(win);
                break;
        }
    }

    _onEnter(win) {
        if (this._tracked.has(win)) return;

        const fullyMaximized = win.maximized_horizontally && win.maximized_vertically;
        if (!fullyMaximized && !win.is_fullscreen()) return;

        const sourceWs = win.get_workspace();
        if (!sourceWs) return;

        const wsm = global.workspace_manager;
        const time = global.get_current_time();
        const dedicatedWs = wsm.append_new_workspace(false, time);

        const unmanagedId = win.connect('unmanaged', () => this._onClosed(win));
        this._tracked.set(win, {
            originalIndex: sourceWs.index(),
            dedicatedWs,
            unmanagedId,
        });

        this._switchTo(dedicatedWs, win, time);
    }

    _onExit(win) {
        const data = this._tracked.get(win);
        if (!data) return;

        const wsm = global.workspace_manager;
        const targetWs = wsm.get_workspace_by_index(data.originalIndex);
        const time = global.get_current_time();

        if (targetWs) this._switchTo(targetWs, win, time);

        try { win.disconnect(data.unmanagedId); } catch (_) {}
        this._tracked.delete(win);

        this._removeIfEmpty(data.dedicatedWs, data.originalIndex);
    }

    _onClosed(win) {
        const data = this._tracked.get(win);
        if (!data) return;
        this._tracked.delete(win);
        this._removeIfEmpty(data.dedicatedWs, data.originalIndex);
    }
    
    _switchTo(ws, win, time) {
        this._bypassSlide = true;
        win.change_workspace(ws);
        ws.activate_with_focus(win, time);
        this._bypassSlide = false;
    }

    _removeIfEmpty(ws, fallbackIndex) {
        if (!ws) return;
        const wsm = global.workspace_manager;
        const idx = ws.index();
        if (idx <= PRIMARY_WS_INDEX || idx >= wsm.get_n_workspaces()) return;
        if (ws.list_windows().length !== 0) return;

        const time = global.get_current_time();
        if (wsm.get_active_workspace() === ws) {
            const fallback = wsm.get_workspace_by_index(fallbackIndex);
            if (fallback) fallback.activate(time);
        }
        try { wsm.remove_workspace(ws, time); } catch (_) {}
    }
}
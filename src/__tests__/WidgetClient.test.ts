import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { WidgetClient } from '../WidgetClient';

// Mock the validation module — every WidgetClient.init() reads from here.
vi.mock('../validation', () => ({
	fetchWidgetConfig: vi.fn().mockResolvedValue({
		ok: true,
		config: {
			widget_id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
			name: 'Test Widget',
			status: 'active',
			theme: {},
			branding: {},
			settings: {
				precall_form: {
					fields: [
						{ id: 'name', field_type: 'Text', label: 'Name', required: true, order: 1 },
						{ id: 'email', field_type: 'Email', label: 'Email', required: true, order: 2 }
					]
				}
			},
			queue_id: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
			config_version: 1
		}
	}),
	initWidgetSession: vi.fn().mockResolvedValue('test-session-token'),
	joinQueue: vi.fn().mockResolvedValue({
		ok: true,
		ticket: {
			ticket_id: 'cccccccc-cccc-cccc-cccc-cccccccccccc',
			ticket_number: 1,
			position: 1,
			estimated_wait_seconds: 60
		}
	}),
	cancelTicket: vi.fn().mockResolvedValue(undefined)
}));

describe('WidgetClient', () => {
	let widget: WidgetClient;

	beforeEach(() => {
		document.body.innerHTML = '';
	});

	afterEach(() => {
		widget?.destroy();
	});

	it('should create an instance with default config', () => {
		widget = new WidgetClient({ widgetKey: 'wk_test' });
		expect(widget).toBeDefined();
	});

	it('should warn when widgetKey is empty', () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		widget = new WidgetClient({ widgetKey: '' });
		expect(warn).toHaveBeenCalledWith('Univerx widget: widgetKey is required');
		warn.mockRestore();
	});

	it('should destroy previous instance on new creation (singleton)', () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const first = new WidgetClient({ widgetKey: 'wk_first' });
		widget = new WidgetClient({ widgetKey: 'wk_second' });
		expect(warn).toHaveBeenCalledWith(
			'Univerx widget: an instance already exists — destroying previous instance'
		);
		warn.mockRestore();
		// first should be destroyed
		expect(document.getElementById('univerx-widget-root')).toBeNull();
		first.destroy(); // no-op, already destroyed
	});

	it('should initialize and render bubble and panel', async () => {
		widget = new WidgetClient({ widgetKey: 'wk_test' });
		await widget.init();

		const root = document.getElementById('univerx-widget-root');
		expect(root).toBeTruthy();
		expect(root?.childNodes.length).toBeGreaterThanOrEqual(2);
	});

	it('should emit ready event on init', async () => {
		widget = new WidgetClient({ widgetKey: 'wk_test' });
		const readyFn = vi.fn();
		widget.on('ready', readyFn);
		await widget.init();
		expect(readyFn).toHaveBeenCalledOnce();
	});

	it('should not double-initialize', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		widget = new WidgetClient({ widgetKey: 'wk_test' });
		await widget.init();
		await widget.init();
		expect(warn).toHaveBeenCalledWith('Univerx widget: already initialized');
		warn.mockRestore();
	});

	it('should open and close the panel', async () => {
		widget = new WidgetClient({ widgetKey: 'wk_test' });
		const openFn = vi.fn();
		const closeFn = vi.fn();
		widget.on('open', openFn);
		widget.on('close', closeFn);

		await widget.init();
		widget.open();
		expect(openFn).toHaveBeenCalledOnce();

		widget.close();
		expect(closeFn).toHaveBeenCalledOnce();
	});

	it('should not open/close before initialization', () => {
		widget = new WidgetClient({ widgetKey: 'wk_test' });
		const openFn = vi.fn();
		widget.on('open', openFn);
		widget.open();
		expect(openFn).not.toHaveBeenCalled();
	});

	it('should dispatch widget:open and widget:close CustomEvents on document', async () => {
		widget = new WidgetClient({ widgetKey: 'wk_test' });
		await widget.init();

		const widgetOpenFn = vi.fn();
		const widgetCloseFn = vi.fn();
		document.addEventListener('widget:open', widgetOpenFn);
		document.addEventListener('widget:close', widgetCloseFn);

		widget.open();
		expect(widgetOpenFn).toHaveBeenCalledOnce();

		widget.close();
		expect(widgetCloseFn).toHaveBeenCalledOnce();

		document.removeEventListener('widget:open', widgetOpenFn);
		document.removeEventListener('widget:close', widgetCloseFn);
	});

	it('should clean up on destroy', async () => {
		widget = new WidgetClient({ widgetKey: 'wk_test' });
		await widget.init();
		expect(document.getElementById('univerx-widget-root')).toBeTruthy();

		widget.destroy();
		expect(document.getElementById('univerx-widget-root')).toBeNull();
	});

	it('should support on/off for event subscription', async () => {
		widget = new WidgetClient({ widgetKey: 'wk_test' });
		const fn = vi.fn();
		widget.on('open', fn);
		widget.off('open', fn);

		await widget.init();
		widget.open();
		expect(fn).not.toHaveBeenCalled();
	});
});

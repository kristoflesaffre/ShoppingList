"""Exercise the Pi worker without a Home Assistant install or physical commands."""
import asyncio
import base64
import time
import importlib.util
from pathlib import Path
import sys
import types
import unittest
from unittest.mock import AsyncMock, patch

for name in ('homeassistant', 'homeassistant.const', 'homeassistant.core', 'homeassistant.helpers', 'homeassistant.helpers.aiohttp_client', 'homeassistant.helpers.event', 'homeassistant.util'):
    sys.modules[name] = types.ModuleType(name)
import datetime
clock = types.SimpleNamespace(hour=21)
sys.modules['homeassistant.util'].dt = types.SimpleNamespace(now=lambda: datetime.datetime(2026, 10, 30, clock.hour, 0))
def mark_callback(function):
    function.is_hass_callback = True  # HA runs unmarked sync listeners in a worker thread
    return function
sys.modules['homeassistant.core'].callback = mark_callback
contact_listeners = []
sys.modules['homeassistant.helpers.event'].async_track_state_change_event = lambda _hass, entities, listener: contact_listeners.append((entities, listener)) or (lambda: None)
sys.modules['homeassistant.const'].EVENT_HOMEASSISTANT_STOP = 'stop'
sys.modules['homeassistant.helpers.aiohttp_client'].async_get_clientsession = lambda hass: hass.session
source = Path(__file__).resolve().parents[1] / 'home-assistant/custom_components/shoppinglist_cinema/__init__.py'
spec = importlib.util.spec_from_file_location('cinema', source, submodule_search_locations=[str(source.parent)])
cinema = importlib.util.module_from_spec(spec)
sys.modules['cinema'] = cinema
spec.loader.exec_module(cinema)


class BridgeTests(unittest.IsolatedAsyncioTestCase):
    async def test_all_start_actions_overlap_before_any_completes(self):
        started = []
        ready, finish = asyncio.Event(), asyncio.Event()
        async def action(name):
            started.append(name)
            if len(started) == 4: ready.set()
            await finish.wait()
        hass = types.SimpleNamespace(states=types.SimpleNamespace(get=lambda _: types.SimpleNamespace(state='on')))
        screen = types.SimpleNamespace(check=lambda: True, open_if_closed=lambda: action('screen'))
        with patch.object(cinema, 'turn_off_samsung', lambda _: action('samsung')), patch.object(cinema, 'ensure_cinema_lights', lambda *_: action('lights')):
            task = asyncio.create_task(cinema.start_cinema(hass, screen, 'scene.cinema', lambda: action('projector')))
            try:
                await asyncio.wait_for(ready.wait(), 1)
                self.assertEqual(started, ['screen', 'samsung', 'lights', 'projector'])
                self.assertFalse(task.done())
            finally:
                finish.set()
                await task

    async def test_failed_parallel_action_waits_for_screen_stop(self):
        moving, finish = asyncio.Event(), asyncio.Event()
        stopped = []
        async def screen_action():
            moving.set()
            try: await finish.wait()
            finally: stopped.append(True)
        async def failed(*_): raise RuntimeError('test-light-failure')
        hass = types.SimpleNamespace(states=types.SimpleNamespace(get=lambda _: types.SimpleNamespace(state='off')))
        screen = types.SimpleNamespace(check=lambda: True, open_if_closed=screen_action)
        with patch.object(cinema, 'turn_off_samsung', AsyncMock()), patch.object(cinema, 'ensure_cinema_lights', failed):
            task = asyncio.create_task(cinema.start_cinema(hass, screen, 'scene.cinema', AsyncMock()))
            await asyncio.wait_for(moving.wait(), 1)
            self.assertFalse(task.done())
            finish.set()
            with self.assertRaisesRegex(RuntimeError, 'test-light-failure'): await task
            self.assertEqual(stopped, [True])

    async def test_cancelled_parallel_start_drains_screen_cleanup(self):
        moving = asyncio.Event()
        stopped = []
        async def screen_action():
            moving.set()
            try: await asyncio.Event().wait()
            finally: stopped.append(True)
        hass = types.SimpleNamespace(states=types.SimpleNamespace(get=lambda _: types.SimpleNamespace(state='off')))
        screen = types.SimpleNamespace(check=lambda: True, open_if_closed=screen_action)
        with patch.object(cinema, 'turn_off_samsung', AsyncMock()), patch.object(cinema, 'ensure_cinema_lights', AsyncMock()):
            task = asyncio.create_task(cinema.start_cinema(hass, screen, 'scene.cinema', AsyncMock()))
            await asyncio.wait_for(moving.wait(), 1)
            task.cancel()
            with self.assertRaises(asyncio.CancelledError): await task
            self.assertEqual(stopped, [True])

    async def run_command(self, power, scene=True, wake_status=200, tv_power='off', selected_scene='Helder', lights='on', contact='on', action='watch:tv:tt0108778:2:7'):
        calls, writes = [], []
        command = {'id': 'command', 'action': action, 'createdAt': 1, 'expiresAt': 9999999999999}
        class Response:
            status = 200
            async def __aenter__(self): return self
            async def __aexit__(self, *_args): pass
            async def json(self): return self.body
        class Session:
            def post(self, url, **kwargs):
                response = Response()
                if url.endswith('/query'):
                    response.body = {'projectorBridges': [{'enabled': True}], 'projectorCommands': [command]}
                else:
                    writes.extend(kwargs['json']['steps'])
                    response.body = {}
                return response
        async def service(domain, action, data, **_kwargs):
            calls.append((domain, action, data))
            if action == 'turn_off' and data['entity_id'] == cinema.SAMSUNG_TV:
                state['tv_power'] = 'off'
            if domain == 'rest_command':
                if wake_status == 200: state['power'] = 'on'
                return {'status': wake_status}
        state = {'power': power, 'tv_power': tv_power}
        def get_state(entity):
            if entity == 'binary_sensor.gang_beneden_voordeur_opening': return types.SimpleNamespace(state=contact)
            if entity == cinema.PLAYER: return types.SimpleNamespace(state=state['power'])
            if entity == cinema.SAMSUNG_TV: return types.SimpleNamespace(state=state['tv_power'])
            if entity == cinema.CINEMA_SELECTOR: return types.SimpleNamespace(state=selected_scene)
            if entity == cinema.CINEMA_LIGHTS: return types.SimpleNamespace(state=lights)
            return object() if scene else None
        hass = types.SimpleNamespace(session=Session(), states=types.SimpleNamespace(get=get_state), services=types.SimpleNamespace(async_call=service, async_register=lambda *_: None), bus=types.SimpleNamespace(async_listen_once=lambda *_: None, async_listen=lambda *_: lambda: None))
        captured = []
        hass.async_create_background_task = lambda coroutine, _name: captured.append(coroutine) or types.SimpleNamespace(cancel=lambda: None)
        await cinema.async_setup(hass, {'shoppinglist_cinema': {'token': 'scoped', 'bridge_id': 'bridge', 'projector_host': '192.168.1.1', 'cinema_scene': 'scene.cinema'}})
        # The last sleep ends the worker after one iteration; no real network or hardware.
        with patch.object(cinema.asyncio, 'open_connection', AsyncMock(side_effect=OSError)), patch.object(cinema.asyncio, 'sleep', AsyncMock(side_effect=asyncio.CancelledError)), patch.object(cinema, 'pause', AsyncMock()):
            with self.assertRaises(asyncio.CancelledError): await captured[0]
        for coroutine in captured[1:]: coroutine.close()
        return calls, writes

    async def test_already_on_never_wakes(self):
        calls, writes = await self.run_command('on')
        self.assertFalse(any(domain == 'rest_command' for domain, *_ in calls))
        self.assertEqual([action for _, action, _ in calls], ['turn_on', 'play_media'])
        self.assertIn(':2:7?', calls[-1][2]['media_content_id'])
        self.assertEqual(writes[-1][-1]['state'], 'sent')

    async def test_unknown_contact_aborts_before_any_device_action(self):
        for contact in ('unknown', 'unavailable'):
            calls, writes = await self.run_command('off', tv_power='on', contact=contact)
            self.assertEqual(calls, [])
            self.assertEqual(writes[-1][-1], {'state': 'failed', 'error': 'screen-sensor-unavailable'})

    async def test_cinema_start_without_title_uses_guard_and_does_not_launch_media(self):
        calls, writes = await self.run_command('on', action='cinema')
        self.assertEqual([action for _, action, _ in calls], ['turn_on'])
        self.assertEqual(writes[-1][-1]['state'], 'sent')
        calls, writes = await self.run_command('off', action='cinema', contact='unavailable')
        self.assertEqual(calls, [])
        self.assertEqual(writes[-1][-1]['state'], 'failed')

    async def test_off_wakes_once_then_opens(self):
        calls, writes = await self.run_command('off')
        self.assertEqual([action for _, action, _ in calls], ['turn_on', 'xgimi_wake_atom', 'play_media'])
        self.assertEqual(writes[-1][-1]['state'], 'sent')

    async def test_failed_wake_never_launches_or_retries(self):
        calls, writes = await self.run_command('off', wake_status=503)
        # A refused Atom press did not go out: tried once more right away, then the start fails.
        self.assertEqual([action for _, action, _ in calls], ['turn_on', 'xgimi_wake_atom', 'xgimi_wake_atom'])
        self.assertEqual(writes[-1][-1], {'state': 'failed', 'error': 'wake-not-confirmed'})

    async def test_missing_scene_does_not_wake(self):
        calls, writes = await self.run_command('off', scene=False)
        self.assertEqual(calls, [])
        self.assertEqual(writes[-1][-1]['state'], 'failed')

    async def test_samsung_on_turns_off_before_cinema_without_touching_projector_power(self):
        calls, writes = await self.run_command('on', tv_power='on')
        self.assertEqual(calls[0], ('media_player', 'turn_off', {'entity_id': cinema.SAMSUNG_TV}))
        self.assertEqual([action for _, action, _ in calls], ['turn_off', 'turn_on', 'play_media'])
        self.assertEqual(writes[-1][-1]['state'], 'sent')

    async def test_samsung_off_is_not_sent_another_power_command(self):
        calls, _ = await self.run_command('on', tv_power='off')
        self.assertFalse(any(action == 'turn_off' for _, action, _ in calls))

    async def test_unknown_samsung_status_does_not_send_a_power_toggle_or_claim_success(self):
        calls, writes = await self.run_command('off', tv_power='unavailable')
        self.assertEqual(calls, [])
        self.assertEqual(writes[-1][-1], {'state': 'failed', 'error': 'samsung-state-unknown'})

    async def test_samsung_shutdown_timeout_is_not_retried(self):
        call = AsyncMock()
        hass = types.SimpleNamespace(states=types.SimpleNamespace(get=lambda _entity: types.SimpleNamespace(state='on')), services=types.SimpleNamespace(async_call=call))
        with patch.object(cinema.time, 'monotonic', side_effect=[0, 16]):
            with self.assertRaisesRegex(RuntimeError, 'samsung-off-not-confirmed'):
                await cinema.turn_off_samsung(hass)
        call.assert_awaited_once_with('media_player', 'turn_off', {'entity_id': cinema.SAMSUNG_TV}, blocking=True)

    async def test_active_cinema_and_awake_projector_only_open_title(self):
        calls, writes = await self.run_command('on', selected_scene='Cinema')
        self.assertEqual([action for _, action, _ in calls], ['play_media'])
        self.assertEqual(writes[-1][-1]['state'], 'sent')

    async def test_cinema_selected_but_lights_off_must_recall_scene(self):
        calls, _ = await self.run_command('on', selected_scene='Cinema', lights='off')
        self.assertEqual([action for _, action, _ in calls], ['turn_on', 'play_media'])

    async def test_unknown_scene_status_does_not_silently_skip_cinema(self):
        calls, _ = await self.run_command('on', selected_scene='unknown')
        self.assertEqual([action for _, action, _ in calls], ['turn_on', 'play_media'])

    def test_invalid_links(self):
        for action in ('watch:movie:tt0108778:1:1', 'watch:tv:tt0108778:1:0', 'https://elsewhere'):
            self.assertIsNone(cinema.target_link(action))




class ScreenWakeTests(unittest.IsolatedAsyncioTestCase):
    """Screen moved by hand: lights, Samsung and projector follow; cinema commands and booting projectors are left alone."""

    async def setup_bridge(self, power='off', tv='off', scene='Helder'):
        calls, tasks = [], []
        state = {'power': power, 'tv': tv}
        async def service(domain, action, data, **_):
            if domain == 'scene':
                calls.append('cinema_scene')
                return
            if domain == 'light':
                calls.append(f"lights_{data['brightness_pct']}")
                return
            if data.get('entity_id') == cinema.SAMSUNG_TV:
                calls.append('samsung_off')
                state['tv'] = 'off'
                return
            calls.append(action)
            if action == 'turn_off':
                state['power'] = 'off'
            if domain == 'rest_command':
                state['power'] = 'on'
                return {'status': 200}
        def get_state(entity):
            if entity == cinema.SAMSUNG_TV: return types.SimpleNamespace(state=state['tv'])
            if entity == cinema.CINEMA_SELECTOR: return types.SimpleNamespace(state=scene)
            if entity == cinema.CINEMA_LIGHTS: return types.SimpleNamespace(state='on')
            return types.SimpleNamespace(state=state['power']) if entity == cinema.PLAYER else None
        hass = types.SimpleNamespace(session=None, states=types.SimpleNamespace(get=get_state), services=types.SimpleNamespace(async_call=service, async_register=lambda *_: None), bus=types.SimpleNamespace(async_listen_once=lambda *_: None, async_listen=lambda *_: lambda: None))
        hass.async_create_background_task = lambda coroutine, _name: coroutine.close() or types.SimpleNamespace(cancel=lambda: None)
        hass.async_create_task = lambda coroutine: tasks.append(coroutine)
        contact_listeners.clear()
        await cinema.async_setup(hass, {'shoppinglist_cinema': {'token': 'scoped', 'bridge_id': 'bridge', 'projector_host': '192.168.1.1', 'cinema_scene': 'scene.cinema'}})
        entities, listener = contact_listeners[0]
        self.assertEqual(entities, ['binary_sensor.gang_beneden_voordeur_opening'])
        self.assertTrue(getattr(listener, 'is_hass_callback', False))
        def change(old, new, restored=False):
            listener(types.SimpleNamespace(data={'old_state': types.SimpleNamespace(state=old), 'new_state': types.SimpleNamespace(state=new, attributes={'restored': restored})}))
        async def run_tasks():
            # The blinds wait for the screen's run time; no real waiting in tests.
            with patch.object(cinema.asyncio, 'open_connection', AsyncMock(side_effect=OSError)), patch.object(cinema, 'pause', AsyncMock()):
                while tasks: await tasks.pop(0)
        return change, run_tasks, calls

    async def test_screen_opening_wakes_projector_once(self):
        change, run_tasks, calls = await self.setup_bridge()
        change('off', 'on')
        await run_tasks()
        self.assertEqual(sorted(calls), ['cinema_scene', 'xgimi_wake_atom'])
        calls.clear()
        # Closed again: one turn-off. Reopened within the cooldown: no second press while it may still be shutting down.
        change('on', 'off')
        await run_tasks()
        change('off', 'on')
        await run_tasks()
        self.assertEqual(sorted(calls), ['cinema_scene', 'lights_20', 'turn_off'])

    async def test_projector_already_on_is_not_pressed(self):
        change, run_tasks, calls = await self.setup_bridge(power='idle')
        change('off', 'on')
        await run_tasks()
        self.assertEqual(calls, ['cinema_scene'])

    async def test_active_cinema_scene_is_not_recalled(self):
        change, run_tasks, calls = await self.setup_bridge(power='idle', scene='Cinema')
        change('off', 'on')
        await run_tasks()
        self.assertEqual(calls, [])

    async def test_screen_opening_turns_samsung_off_and_wakes_projector(self):
        change, run_tasks, calls = await self.setup_bridge(tv='on')
        change('off', 'on')
        await run_tasks()
        self.assertEqual(sorted(calls), ['cinema_scene', 'samsung_off', 'xgimi_wake_atom'])

    async def test_samsung_turned_off_even_when_projector_already_on(self):
        change, run_tasks, calls = await self.setup_bridge(power='idle', tv='on')
        change('off', 'on')
        await run_tasks()
        self.assertEqual(sorted(calls), ['cinema_scene', 'samsung_off'])

    async def test_screen_closing_never_touches_samsung(self):
        change, run_tasks, calls = await self.setup_bridge(power='idle', tv='off')
        change('on', 'off')
        await run_tasks()
        self.assertEqual(sorted(calls), ['lights_20', 'turn_off'])

    async def test_screen_closing_turns_projector_off_once(self):
        change, run_tasks, calls = await self.setup_bridge(power='playing')
        change('on', 'off')
        await run_tasks()
        self.assertEqual(sorted(calls), ['lights_20', 'turn_off'])

    async def test_screen_closing_sends_nothing_to_an_off_or_unknown_projector(self):
        for power in ('off', 'unavailable'):
            change, run_tasks, calls = await self.setup_bridge(power=power)
            change('on', 'off')
            await run_tasks()
            self.assertEqual(calls, ['lights_20'])

    async def test_recovery_or_restored_state_is_not_an_opening(self):
        change, run_tasks, calls = await self.setup_bridge()
        change('unavailable', 'on'); change('off', 'on', restored=True); change('unavailable', 'off')
        await run_tasks()
        self.assertEqual(calls, [])

class StremioLightsTests(unittest.IsolatedAsyncioTestCase):
    """Stremio pause dims the living room to 20 %; play brings back Cinema."""

    SAMPLE = ("package=com.stremio.one\n      active=true\n      state=PlaybackState {state=%s(2), position=2375404, speed=1.0}\n"
              "      package=com.spotify.tv.android\n      active=true\n      state=PlaybackState {state=PLAYING(3), position=1}")

    def test_parse_reads_stremio_not_other_apps(self):
        self.assertEqual(cinema.stremio_playback(self.SAMPLE % 'PAUSED'), 'PAUSED')
        self.assertEqual(cinema.stremio_playback(self.SAMPLE % 'PLAYING'), 'PLAYING')
        self.assertIsNone(cinema.stremio_playback('package=com.spotify.tv.android\n active=true\n state=PlaybackState {state=PLAYING(3)}'))
        self.assertIsNone(cinema.stremio_playback(None))
        # Full dumpsys: other lines between the package and its state; a Stremio session without a state is skipped.
        full = ("package=com.stremio.one\n launchIntent=null\n mediaButtonReceiver=MBR {pkg=com.stremio.one}\n active=true\n"
                " state=PlaybackState {state=PLAYING(3), position=1}\npackage=com.netflix.ninja\n state=PlaybackState {state=PAUSED(2)}")
        self.assertEqual(cinema.stremio_playback(full), 'PLAYING')
        self.assertIsNone(cinema.stremio_playback('package=com.stremio.one\n launchIntent=null\npackage=x\n state=PlaybackState {state=PAUSED(2)}'))

    def test_pause_dims_and_every_playback_start_brings_cinema(self):
        self.assertEqual(cinema.playback_lights('PLAYING', 'PAUSED'), 'dim')
        for previous in ('PAUSED', None, 'STOPPED', 'NONE', 'CONNECTING'):
            self.assertEqual(cinema.playback_lights(previous, 'PLAYING'), 'cinema')
        for previous, current in ((None, 'PAUSED'), ('PLAYING', 'BUFFERING'), ('BUFFERING', 'PLAYING'), ('PLAYING', None), ('PLAYING', 'PLAYING'), ('PAUSED', 'STOPPED')):
            self.assertIsNone(cinema.playback_lights(previous, current))

    async def test_watcher_follows_pause_and_play(self):
        readings = iter(['PLAYING', 'PAUSED', 'PAUSED', 'PLAYING'])
        calls, captured = [], []
        async def service(domain, action, data, **_):
            if domain == 'androidtv':
                return {cinema.ADB_PLAYER: {'adb_response': self.SAMPLE % next(readings)}}
            calls.append('cinema_scene' if domain == 'scene' else f"lights_{data['brightness_pct']}")
        def get_state(entity):
            if entity == cinema.PLAYER: return types.SimpleNamespace(state='playing', attributes={'app_id': 'com.stremio.one'})
            if entity == cinema.CINEMA_SELECTOR: return types.SimpleNamespace(state='Helder')
            if entity == cinema.CINEMA_LIGHTS: return types.SimpleNamespace(state='on')
            return types.SimpleNamespace(state='off', attributes={})
        hass = types.SimpleNamespace(session=None, states=types.SimpleNamespace(get=get_state), services=types.SimpleNamespace(async_call=service, async_register=lambda *_: None), bus=types.SimpleNamespace(async_listen_once=lambda *_: None, async_listen=lambda *_: lambda: None))
        hass.async_create_background_task = lambda coroutine, name: captured.append((name, coroutine)) or types.SimpleNamespace(cancel=lambda: None)
        hass.async_create_task = lambda coroutine: coroutine.close()
        await cinema.async_setup(hass, {'shoppinglist_cinema': {'token': 'scoped', 'bridge_id': 'bridge', 'projector_host': '192.168.1.1', 'cinema_scene': 'scene.cinema'}})
        watcher = next(c for n, c in captured if 'Stremio' in n)
        for n, c in captured:
            if c is not watcher: c.close()
        with patch.object(cinema.asyncio, 'sleep', AsyncMock(side_effect=[None, None, None, asyncio.CancelledError])):
            with self.assertRaises(asyncio.CancelledError): await watcher
        # First reading PLAYING already brings Cinema; pause dims; play again brings Cinema back.
        self.assertEqual(calls, ['cinema_scene', 'lights_20', 'cinema_scene'])

    async def watch(self, app_id, adb, sleeps):
        calls, captured, reloads = [], [], []
        async def service(domain, action, data, **_):
            if domain == 'androidtv':
                return adb()
            calls.append('cinema_scene' if domain == 'scene' else f"lights_{data['brightness_pct']}")
        def get_state(entity):
            if entity == cinema.PLAYER: return types.SimpleNamespace(state='on', attributes={'app_id': app_id})
            if entity == cinema.CINEMA_SELECTOR: return types.SimpleNamespace(state='Helder')
            if entity == cinema.CINEMA_LIGHTS: return types.SimpleNamespace(state='on')
            return types.SimpleNamespace(state='off', attributes={})
        async def reload(entry): reloads.append(entry)
        hass = types.SimpleNamespace(session=None, states=types.SimpleNamespace(get=get_state), services=types.SimpleNamespace(async_call=service, async_register=lambda *_: None), bus=types.SimpleNamespace(async_listen_once=lambda *_: None, async_listen=lambda *_: lambda: None),
                                     config_entries=types.SimpleNamespace(async_reload=reload))
        hass.async_create_background_task = lambda coroutine, name: captured.append((name, coroutine)) or types.SimpleNamespace(cancel=lambda: None)
        hass.async_create_task = lambda coroutine: coroutine.close()
        await cinema.async_setup(hass, {'shoppinglist_cinema': {'token': 'scoped', 'bridge_id': 'bridge', 'projector_host': '192.168.1.1', 'cinema_scene': 'scene.cinema'}})
        watcher = next(c for n, c in captured if 'Stremio' in n)
        for n, c in captured:
            if c is not watcher: c.close()
        with patch.object(cinema.asyncio, 'sleep', AsyncMock(side_effect=[None] * sleeps + [asyncio.CancelledError])):
            with self.assertRaises(asyncio.CancelledError): await watcher
        return calls, reloads

    async def test_watcher_reads_stremio_even_when_ha_reports_another_app(self):
        # Home Assistant's app_id is unreliable (gone on pause, other id after a restart): read whenever the projector is on.
        readings = iter(['PLAYING', 'PAUSED'])
        calls, _ = await self.watch('com.google.android.tvlauncher', lambda: {cinema.ADB_PLAYER: {'adb_response': self.SAMPLE % next(readings)}}, 1)
        self.assertEqual(calls, ['cinema_scene', 'lights_20'])

    async def test_failing_adb_reloads_the_integration_once(self):
        def adb(): raise RuntimeError('adb-unavailable')
        calls, reloads = await self.watch('com.stremio.one', adb, 6)
        self.assertEqual(calls, [])
        self.assertEqual(reloads, [cinema.ADB_ENTRY])

class BlindsTests(unittest.IsolatedAsyncioTestCase):
    """Screen opened: blinds closed; before 19:00 the right one half open for the cat."""

    def test_targets_by_time(self):
        self.assertEqual(cinema.blind_targets(19), {cinema.BLIND_LEFT: 0, cinema.BLIND_RIGHT: 0})
        self.assertEqual(cinema.blind_targets(18), {cinema.BLIND_LEFT: 0, cinema.BLIND_RIGHT: 50})

    async def run_blinds(self, hour, left, right, fail=False):
        calls = []
        async def service(domain, action, data, **_):
            if fail: raise OSError('hub')
            calls.append((data['entity_id'], data['position']))
        positions = {cinema.BLIND_LEFT: left, cinema.BLIND_RIGHT: right}
        def get_state(entity):
            return types.SimpleNamespace(state='open', attributes={'current_position': positions[entity]}) if entity in positions and positions[entity] is not None else None
        hass = types.SimpleNamespace(states=types.SimpleNamespace(get=get_state), services=types.SimpleNamespace(async_call=service))
        clock.hour = hour
        try:
            await cinema.set_blinds_for_screen(hass)
        finally:
            clock.hour = 21
        return calls

    async def test_evening_closes_both(self):
        self.assertEqual(await self.run_blinds(20, 30, 9), [(cinema.BLIND_LEFT, 0), (cinema.BLIND_RIGHT, 0)])

    async def test_daytime_left_closed_right_cat_door(self):
        self.assertEqual(await self.run_blinds(15, 30, 0), [(cinema.BLIND_LEFT, 0), (cinema.BLIND_RIGHT, 50)])

    async def test_blinds_already_in_place_or_unknown_get_nothing(self):
        self.assertEqual(await self.run_blinds(20, 0, 0), [])
        self.assertEqual(await self.run_blinds(15, None, 50), [])

    async def test_failing_hub_never_raises(self):
        self.assertEqual(await self.run_blinds(20, 30, 30, fail=True), [])

    async def test_blinds_wait_for_the_screen_stop(self):
        # Same 433 MHz band: no blind may move before the screen got its STOP.
        events = []
        release = asyncio.Event()
        async def screen_action():
            events.append('screen-up')
            await release.wait()
            events.append('screen-stop')
        async def blinds():
            events.append('blinds')
        hass = types.SimpleNamespace(states=types.SimpleNamespace(get=lambda _: types.SimpleNamespace(state='off')))
        screen = types.SimpleNamespace(check=lambda: True, open_if_closed=screen_action)
        with patch.object(cinema, 'RF_GAP', 0), patch.object(cinema, 'turn_off_samsung', AsyncMock()), patch.object(cinema, 'ensure_cinema_lights', AsyncMock()):
            task = asyncio.create_task(cinema.start_cinema(hass, screen, 'scene.cinema', AsyncMock(), blinds()))
            await asyncio.sleep(0.05)
            self.assertEqual(events, ['screen-up'])
            release.set()
            await task
        self.assertEqual(events, ['screen-up', 'screen-stop', 'blinds'])

    async def test_blinds_still_move_when_the_screen_failed(self):
        moved = []
        async def failed_screen(): raise RuntimeError('screen-opening-not-confirmed')
        async def blinds(): moved.append(True)
        hass = types.SimpleNamespace(states=types.SimpleNamespace(get=lambda _: types.SimpleNamespace(state='off')))
        screen = types.SimpleNamespace(check=lambda: True, open_if_closed=failed_screen)
        with patch.object(cinema, 'RF_GAP', 0), patch.object(cinema, 'turn_off_samsung', AsyncMock()), patch.object(cinema, 'ensure_cinema_lights', AsyncMock()):
            with self.assertRaisesRegex(RuntimeError, 'screen-opening-not-confirmed'):
                await cinema.start_cinema(hass, screen, 'scene.cinema', AsyncMock(), blinds())
        self.assertEqual(moved, [True])

class StopTests(unittest.IsolatedAsyncioTestCase):
    """«Film stoppen»: screen down, projector off, living room 20 %."""

    def make(self, contact='on', down='RE9XTg==', closes=True):
        calls = []
        state = {'contact': contact}
        async def service(domain, action, data, **_):
            calls.append((domain, action, data.get('command') or data.get('brightness_pct') or data.get('entity_id')))
            if domain == 'remote' and closes:
                state['contact'] = 'off'
        def get_state(entity):
            if entity == cinema.CONTACT: return types.SimpleNamespace(state=state['contact'], attributes={})
            if entity == 'remote.rm4': return types.SimpleNamespace(state='on')
            return None
        hass = types.SimpleNamespace(states=types.SimpleNamespace(get=get_state), services=types.SimpleNamespace(async_call=service))
        settings = {'remote_entity': 'remote.rm4', 'battery_entity': 'sensor.battery', 'up': 'VVA=', 'stop': 'U1RPUA=='}
        if down: settings['down'] = down
        return hass, cinema.ScreenGuard(hass, settings), calls

    async def test_stop_closes_screen_turns_projector_off_and_dims(self):
        hass, screen, calls = self.make()
        off = AsyncMock()
        await cinema.stop_cinema(hass, screen, off)
        off.assert_awaited_once()
        self.assertIn(('remote', 'send_command', 'b64:RE9XTg=='), calls)
        self.assertIn(('light', 'turn_on', 20), calls)
        self.assertEqual(sum(1 for c in calls if c[0] == 'remote'), 1)

    async def test_closed_screen_gets_no_command_but_lights_and_projector_still_go(self):
        hass, screen, calls = self.make(contact='off')
        off = AsyncMock()
        await cinema.stop_cinema(hass, screen, off)
        off.assert_awaited_once()
        self.assertEqual([c for c in calls if c[0] == 'remote'], [])
        self.assertIn(('light', 'turn_on', 20), calls)

    async def test_missing_down_code_still_dims_and_turns_off_then_reports(self):
        hass, screen, calls = self.make(down=None)
        off = AsyncMock()
        with self.assertRaisesRegex(RuntimeError, 'screen-down-not-configured'):
            await cinema.stop_cinema(hass, screen, off)
        off.assert_awaited_once()
        self.assertIn(('light', 'turn_on', 20), calls)

    async def test_screen_that_never_closes_gets_one_more_down_then_is_reported(self):
        hass, screen, calls = self.make(closes=False)
        with patch.object(cinema.asyncio, 'sleep', AsyncMock()):
            with self.assertRaisesRegex(RuntimeError, 'screen-closing-not-confirmed'):
                await screen.close_if_open(timeout=-1, retry_timeout=-1)
        self.assertEqual(sum(1 for c in calls if c[0] == 'remote'), 2)
        self.assertFalse(screen.moving)


class ButtonToggleTests(unittest.IsolatedAsyncioTestCase):
    async def setup_toggle(self, contact):
        registered, tasks = {}, []
        def get_state(entity):
            if entity == cinema.CONTACT: return types.SimpleNamespace(state=contact, attributes={})
            if entity == 'scene.cinema': return types.SimpleNamespace(state='scening')
            return None
        hass = types.SimpleNamespace(session=None, states=types.SimpleNamespace(get=get_state),
            services=types.SimpleNamespace(async_call=AsyncMock(), async_register=lambda domain, name, handler: registered.__setitem__(f'{domain}.{name}', handler)),
            bus=types.SimpleNamespace(async_listen_once=lambda *_: None, async_listen=lambda *_: lambda: None))
        hass.async_create_background_task = lambda coroutine, _name: coroutine.close() or types.SimpleNamespace(cancel=lambda: None)
        hass.async_create_task = lambda coroutine: tasks.append(coroutine)
        contact_listeners.clear()
        await cinema.async_setup(hass, {'shoppinglist_cinema': {'token': 'scoped', 'bridge_id': 'bridge', 'projector_host': '192.168.1.1', 'cinema_scene': 'scene.cinema'}})
        return registered['shoppinglist_cinema.toggle'], tasks

    async def test_closed_screen_starts_cinema(self):
        press, tasks = await self.setup_toggle('off')
        with patch.object(cinema, 'start_cinema', AsyncMock()) as start, patch.object(cinema, 'stop_cinema', AsyncMock()) as stop:
            await press(None)
            while tasks: await tasks.pop(0)
        start.assert_awaited_once()
        stop.assert_not_awaited()

    async def test_open_screen_stops_cinema(self):
        press, tasks = await self.setup_toggle('on')
        with patch.object(cinema, 'start_cinema', AsyncMock()) as start, patch.object(cinema, 'stop_cinema', AsyncMock()) as stop:
            await press(None)
            while tasks: await tasks.pop(0)
        stop.assert_awaited_once()
        start.assert_not_awaited()

    async def test_second_press_while_running_is_ignored(self):
        press, tasks = await self.setup_toggle('off')
        with patch.object(cinema, 'start_cinema', AsyncMock()) as start:
            await press(None)
            await press(None)
            self.assertEqual(len(tasks), 1)
            while tasks: await tasks.pop(0)
            await press(None)
            while tasks: await tasks.pop(0)
        self.assertEqual(start.await_count, 2)

    async def test_press_while_the_screen_moves_is_an_emergency_stop(self):
        guards = []
        class Captured(cinema.ScreenGuard):
            def __init__(self, *args, **kwargs):
                super().__init__(*args, **kwargs)
                guards.append(self)
        with patch.object(cinema, 'ScreenGuard', Captured):
            press, tasks = await self.setup_toggle('on')
        guards[0].moving = True
        with patch.object(Captured, 'stop_burst', AsyncMock()) as burst, patch.object(cinema, 'start_cinema', AsyncMock()) as start, patch.object(cinema, 'stop_cinema', AsyncMock()) as stop:
            await press(None)
            while tasks: await tasks.pop(0)
        burst.assert_awaited_once_with('button')
        start.assert_not_awaited()
        stop.assert_not_awaited()

    async def test_short_press_cancels_a_running_long_press_ambience_and_starts_cinema(self):
        registered, listeners, tasks = {}, [], []
        def get_state(entity):
            if entity == cinema.CONTACT: return types.SimpleNamespace(state='off', attributes={})
            if entity == 'scene.cinema': return types.SimpleNamespace(state='scening')
            return None
        hass = types.SimpleNamespace(session=None, states=types.SimpleNamespace(get=get_state),
            services=types.SimpleNamespace(async_call=AsyncMock(), async_register=lambda domain, name, handler: registered.__setitem__(f'{domain}.{name}', handler)),
            bus=types.SimpleNamespace(async_listen_once=lambda *_: None, async_listen=lambda event, handler: listeners.append(handler) or (lambda: None)))
        hass.async_create_background_task = lambda coroutine, _name: coroutine.close() or types.SimpleNamespace(cancel=lambda: None)
        def create(coroutine):
            task = asyncio.ensure_future(coroutine)
            tasks.append(task)
            return task
        hass.async_create_task = create
        contact_listeners.clear()
        waking, never = asyncio.Event(), asyncio.Event()
        async def wol_that_never_wakes_the_tv(*_args):
            waking.set()
            await never.wait()  # the Samsung does not wake: minutes of WOL attempts
        hass.async_add_executor_job = wol_that_never_wakes_the_tv
        with patch.object(cinema, 'samsung_power', AsyncMock(return_value='off')), \
             patch.object(cinema, 'start_cinema', AsyncMock()) as start:
            await cinema.async_setup(hass, {'shoppinglist_cinema': {'token': 'scoped', 'bridge_id': 'bridge', 'projector_host': '192.168.1.1', 'cinema_scene': 'scene.cinema'}})
            press = registered['shoppinglist_cinema.toggle']
            on_button = next(h for h in listeners if 'BUTTON_LONG' in h.__code__.co_names)
            on_button(types.SimpleNamespace(data={'device_ieee': cinema.BUTTON_IEEE, 'command': cinema.BUTTON_LONG}))
            await asyncio.wait_for(waking.wait(), 1)
            ambience = tasks[0]
            with self.assertLogs(cinema._LOGGER, 'WARNING') as logs:
                await press(None)
                await asyncio.wait_for(asyncio.gather(*tasks[1:]), 1)
        self.assertTrue(ambience.cancelled())
        start.assert_awaited_once()
        self.assertTrue(any('cancelling the running ambience start' in line for line in logs.output))

    async def setup_button(self, contact, app_id, switch_on=True):
        registered, listeners, tasks = {}, [], []
        calls = []
        def get_state(entity):
            if entity == cinema.CONTACT: return types.SimpleNamespace(state=contact, attributes={})
            if entity == 'scene.cinema': return types.SimpleNamespace(state='scening')
            if entity == cinema.PLAYER: return types.SimpleNamespace(state='on', attributes={'app_id': app_id})
            return None
        async def service(domain, name, data, **_):
            calls.append((domain, name, data.get('entity_id')))
        hass = types.SimpleNamespace(session=None, states=types.SimpleNamespace(get=get_state),
            services=types.SimpleNamespace(async_call=service, async_register=lambda domain, name, handler: registered.__setitem__(f'{domain}.{name}', handler)),
            bus=types.SimpleNamespace(async_listen_once=lambda *_: None, async_listen=lambda event, handler: listeners.append(handler) or (lambda: None)))
        hass.async_create_background_task = lambda coroutine, _name: coroutine.close() or types.SimpleNamespace(cancel=lambda: None)
        def create(coroutine):
            task = asyncio.ensure_future(coroutine)
            tasks.append(task)
            return task
        hass.async_create_task = create
        hass.async_add_executor_job = AsyncMock(return_value=None)
        contact_listeners.clear()
        # «Ook rond de tv» switched on, so the ambience app in front counts as the ambience mode.
        store = lambda _path: types.SimpleNamespace(value={'enabled': switch_on, 'calibrating': False, 'mask': None}, load=lambda: None, save=lambda _v: None)
        with patch.object(cinema, 'SettingsStore', store):
            await cinema.async_setup(hass, {'shoppinglist_cinema': {'token': 'scoped', 'bridge_id': 'bridge', 'projector_host': '192.168.1.1', 'cinema_scene': 'scene.cinema'}})
        on_button = next(h for h in listeners if 'BUTTON_LONG' in h.__code__.co_names)
        return registered['shoppinglist_cinema.toggle'], on_button, tasks, calls

    async def test_long_press_while_the_ambience_shows_turns_everything_off_and_brightens(self):
        _press, on_button, tasks, calls = await self.setup_button('off', cinema.APK_PACKAGE)
        with patch.object(cinema, 'turn_off_samsung', AsyncMock()) as samsung_off, patch.object(cinema, 'pick_video') as pick:
            with self.assertLogs(cinema._LOGGER, 'WARNING'):
                on_button(types.SimpleNamespace(data={'device_ieee': cinema.BUTTON_IEEE, 'command': cinema.BUTTON_LONG}))
                await asyncio.wait_for(asyncio.gather(*tasks), 1)
        pick.assert_not_called()
        samsung_off.assert_awaited_once()
        self.assertIn(('scene', 'turn_on', cinema.BRIGHT_SCENE), calls)
        self.assertIn(('media_player', 'turn_off', cinema.PLAYER), calls)

    async def test_long_press_after_a_restart_still_ends_the_ambience_that_shows(self):
        # Home Assistant restarted during a long-press ambience: no forced flag, switch off, but the app is in front.
        _press, on_button, tasks, calls = await self.setup_button('off', cinema.APK_PACKAGE, switch_on=False)
        with patch.object(cinema, 'turn_off_samsung', AsyncMock()) as samsung_off, patch.object(cinema, 'pick_video') as pick:
            with self.assertLogs(cinema._LOGGER, 'WARNING'):
                on_button(types.SimpleNamespace(data={'device_ieee': cinema.BUTTON_IEEE, 'command': cinema.BUTTON_LONG}))
                await asyncio.wait_for(asyncio.gather(*tasks), 1)
        pick.assert_not_called()
        samsung_off.assert_awaited_once()
        self.assertIn(('scene', 'turn_on', cinema.BRIGHT_SCENE), calls)

    async def test_short_press_while_the_ambience_shows_goes_straight_to_cinema(self):
        press, _on_button, tasks, calls = await self.setup_button('off', cinema.APK_PACKAGE)
        with patch.object(cinema, 'start_cinema', AsyncMock()) as start, patch.object(cinema, 'stop_cinema', AsyncMock()) as stop:
            with self.assertLogs(cinema._LOGGER, 'WARNING') as logs:
                await press(None)
                await asyncio.wait_for(asyncio.gather(*tasks), 1)
        start.assert_awaited_once()
        stop.assert_not_awaited()
        self.assertTrue(any('from ambience to cinema' in line for line in logs.output))
        self.assertNotIn(('scene', 'turn_on', cinema.BRIGHT_SCENE), calls)

    async def test_ambience_app_still_in_front_after_the_cinema_start_is_closed(self):
        # The projector was unreachable at the press, so the app could not be closed before the screen run.
        press, _on_button, tasks, _calls = await self.setup_button('off', cinema.APK_PACKAGE)
        with patch.object(cinema, 'start_cinema', AsyncMock()):
            with self.assertLogs(cinema._LOGGER, 'WARNING') as logs:
                await press(None)
                await asyncio.wait_for(asyncio.gather(*tasks), 1)
        self.assertTrue(any('still in front after the cinema start' in line for line in logs.output))

    async def wake_harness(self, player, adb_state='unavailable', reachable=True, wakes_on=None):
        # ensure_on as the cinema start gets it, with a fake clock: `wakes_on` = which wake makes the projector awake.
        registered, listeners, calls = {}, [], []
        state = {'player': player, 'adb': adb_state}
        def get_state(entity):
            if entity == cinema.CONTACT: return types.SimpleNamespace(state='off', attributes={})
            if entity == 'scene.cinema': return types.SimpleNamespace(state='scening')
            if entity == cinema.PLAYER: return types.SimpleNamespace(state=state['player'], attributes={})
            if entity == cinema.ADB_PLAYER: return types.SimpleNamespace(state=state['adb'], attributes={})
            if entity == cinema.PROJECTOR_REMOTE: return types.SimpleNamespace(state='on' if state['player'] != 'unavailable' else 'unavailable', attributes={})
            return None
        async def service(domain, name, data, **_):
            label = data.get('command') if name in ('send_command', 'adb_command') else name
            calls.append(label)
            if wakes_on and label == wakes_on:
                state['player'] = 'on'
            if domain == 'rest_command':
                return {'status': 200}
            return {}
        async def executor(func, *args):
            calls.append('wol' if func is cinema.send_wol else func.__name__)
            return None
        hass = types.SimpleNamespace(session=None, states=types.SimpleNamespace(get=get_state),
            services=types.SimpleNamespace(async_call=service, async_register=lambda domain, name, handler: registered.__setitem__(f'{domain}.{name}', handler)),
            bus=types.SimpleNamespace(async_listen_once=lambda *_: None, async_listen=lambda event, handler: listeners.append(handler) or (lambda: None)))
        hass.async_create_background_task = lambda coroutine, _name: coroutine.close() or types.SimpleNamespace(cancel=lambda: None)
        tasks = []
        hass.async_create_task = lambda coroutine: tasks.append(asyncio.ensure_future(coroutine)) or tasks[-1]
        hass.async_add_executor_job = executor
        contact_listeners.clear()
        await cinema.async_setup(hass, {'shoppinglist_cinema': {'token': 'scoped', 'bridge_id': 'bridge', 'projector_host': '192.168.1.1', 'cinema_scene': 'scene.cinema'}})
        captured = []
        async def start(_hass, _screen, _scene, ensure_on, blinds=None):
            if blinds: blinds.close()
            captured.append(ensure_on)
        with patch.object(cinema, 'start_cinema', start):
            await registered['shoppinglist_cinema.toggle'](None)
            await asyncio.gather(*tasks)
        clock = [1000.0]
        async def fake_sleep(seconds): clock[0] += seconds
        class Writer:
            def close(self): pass
            async def wait_closed(self): pass
        async def connect(*_):
            if not reachable: raise OSError
            return None, Writer()
        async def run():
            with patch.object(cinema.time, 'monotonic', lambda: clock[0]), patch.object(cinema.asyncio, 'sleep', fake_sleep), \
                 patch.object(cinema.asyncio, 'open_connection', connect):
                await captured[0]()
        calls.clear()
        return run, calls, state, clock

    async def test_asleep_projector_gets_the_network_wakeup_first(self):
        run, calls, _state, _clock = await self.wake_harness('off', wakes_on='KEYCODE_WAKEUP')
        await run()
        self.assertEqual(calls[:2], ['wol', 'KEYCODE_WAKEUP'])
        self.assertNotIn('xgimi_wake_atom', calls)

    async def test_asleep_projector_that_ignores_the_wakeup_gets_one_atom_press(self):
        run, calls, _state, _clock = await self.wake_harness('off', wakes_on='xgimi_wake_atom')
        with self.assertLogs(cinema._LOGGER, 'WARNING'):
            await run()
        self.assertEqual(calls.count('xgimi_wake_atom'), 1)
        self.assertLess(calls.index('KEYCODE_WAKEUP'), calls.index('xgimi_wake_atom'))

    async def test_fully_off_projector_gets_the_atom_and_a_second_press_later(self):
        run, calls, _state, _clock = await self.wake_harness('unavailable', reachable=False)
        with self.assertLogs(cinema._LOGGER, 'WARNING'), self.assertRaisesRegex(RuntimeError, 'projector-not-ready'):
            await run()
        self.assertEqual(calls.count('xgimi_wake_atom'), cinema.WAKE_ATOM_MAX)
        self.assertNotIn('KEYCODE_WAKEUP', calls)

    async def test_booting_projector_on_the_network_never_gets_the_power_key(self):
        # On the network but Android TV Remote not connected yet: may be booting, a power key could switch it off.
        run, calls, _state, _clock = await self.wake_harness('unavailable', reachable=True)
        with self.assertLogs(cinema._LOGGER, 'WARNING'), self.assertRaisesRegex(RuntimeError, 'projector-not-ready'):
            await run()
        self.assertNotIn('xgimi_wake_atom', calls)
        self.assertGreater(calls.count('wol'), 3)

    async def test_projector_awake_over_adb_counts_as_awake(self):
        run, calls, _state, _clock = await self.wake_harness('unavailable', adb_state='idle')
        await run()
        self.assertEqual(calls, [])

    async def test_unknown_screen_sensor_does_nothing(self):
        press, tasks = await self.setup_toggle('unavailable')
        with patch.object(cinema, 'start_cinema', AsyncMock()) as start, patch.object(cinema, 'stop_cinema', AsyncMock()) as stop:
            await press(None)
            while tasks: await tasks.pop(0)
        start.assert_not_awaited()
        stop.assert_not_awaited()


class SeekHelperTests(unittest.TestCase):
    def test_only_three_rewind_steps_are_allowed(self):
        self.assertEqual(cinema.SEEK_BACK, {'seek-back:60': 60000, 'seek-back:120': 120000, 'seek-back:300': 300000})

    def test_play_pause_is_a_bridge_action(self):
        import inspect
        self.assertIn("'play-pause'", inspect.getsource(cinema.async_setup))
        # Resume after pause: the Stremio media session decides, not Home Assistant's foreground-app state.
        self.assertIn("await control('play-pause', 'play-pause-failed')", inspect.getsource(cinema.async_setup))
        self.assertNotIn('stremio-not-playing', inspect.getsource(cinema.async_setup))

    def test_ambience_light_loop_never_holds_up_home_assistant_start(self):
        import inspect
        # A loop picked up during start-up as a normal task made Home Assistant wait 5 min («Setup timed out»).
        self.assertIn("async_create_background_task(run(), 'ShoppingList ambience lights')", inspect.getsource(cinema.async_setup))

    def test_ambience_lights_never_run_while_the_screen_moves_or_is_open(self):
        contact = lambda value: types.SimpleNamespace(state=value, attributes={})
        self.assertTrue(cinema.screen_lets_ambience_run(contact('off'), False))
        self.assertFalse(cinema.screen_lets_ambience_run(contact('off'), True))
        self.assertFalse(cinema.screen_lets_ambience_run(contact('on'), False))
        self.assertTrue(cinema.screen_lets_ambience_run(None, False))
        import inspect
        source = inspect.getsource(cinema.async_setup)
        # 22/11 18:13: the loop was picked up again during the screen run and took screenshots up to the STOP.
        self.assertIn("if busy.locked() or not screen_lets_ambience_run(hass.states.get(CONTACT), screen.moving):", source)
        self.assertIn("and screen_lets_ambience_run(hass.states.get(CONTACT), screen.moving))", source)
        self.assertIn("raise RuntimeError('screen-moving')", source)

    def test_an_adb_hiccup_does_not_end_the_ambience(self):
        state = lambda value, app=None: types.SimpleNamespace(state=value, attributes={'app_id': app} if app else {})
        self.assertFalse(cinema.ambience_ended(state('unavailable')))
        self.assertFalse(cinema.ambience_ended(state('unknown')))
        self.assertFalse(cinema.ambience_ended(state('on', cinema.APK_PACKAGE)))
        self.assertFalse(cinema.ambience_ended(state('on')))
        self.assertTrue(cinema.ambience_ended(state('off')))
        self.assertTrue(cinema.ambience_ended(None))
        self.assertTrue(cinema.ambience_ended(state('on', cinema.STREMIO)))

    def test_xray_frame_is_a_bridge_action(self):
        import inspect
        source = inspect.getsource(cinema.async_setup)
        self.assertIn("'xray-frame'", source)
        self.assertIn("f'{owner}:xray-frame'", source)
        self.assertIn('FRAME_TTL_MS', source)

    def test_frame_is_a_small_jpeg_with_brightness(self):
        import base64, io
        from PIL import Image
        png = io.BytesIO()
        Image.new('RGB', (1920, 1080), (200, 30, 40)).save(png, 'PNG')
        width, height, jpeg, brightness = cinema.encode_frame(base64.b64encode(png.getvalue()).decode())
        self.assertEqual((width, height), (960, 540))
        self.assertTrue(base64.b64decode(jpeg).startswith(b'\xff\xd8'))
        self.assertLess(len(jpeg), 60_000)
        self.assertGreater(brightness, 50)
        with self.assertRaises(RuntimeError):
            cinema.encode_frame('not base64!')
        with self.assertRaises(RuntimeError):
            cinema.encode_frame(base64.b64encode(b'tiny').decode())

    def test_embedded_helper_matches_its_hash(self):
        import base64, hashlib
        self.assertEqual(hashlib.sha256(base64.b64decode(cinema.DEX_BASE64)).hexdigest(), cinema.DEX_SHA256)


class SamsungPowerTests(unittest.IsolatedAsyncioTestCase):
    """The TV's own PowerState decides; Home Assistant's «off» can be stale after a missed turn_off."""
    def hass(self, ha_state):
        call = AsyncMock()
        return types.SimpleNamespace(states=types.SimpleNamespace(get=lambda _e: types.SimpleNamespace(state=ha_state)), services=types.SimpleNamespace(async_call=call)), call

    async def test_tv_really_on_while_home_assistant_says_off_is_turned_off(self):
        hass, call = self.hass('off')
        with patch.object(cinema, 'samsung_power', AsyncMock(side_effect=['on', 'standby'])), patch.object(cinema.asyncio, 'sleep', AsyncMock()):
            await cinema.turn_off_samsung(hass)
        call.assert_awaited_once_with('media_player', 'turn_off', {'entity_id': cinema.SAMSUNG_TV}, blocking=True)

    async def test_missed_turn_off_is_sent_again_while_the_tv_still_reports_on(self):
        hass, call = self.hass('on')
        powers = ['on'] + ['on'] * 2 + ['standby']
        clock = iter([0, 0, 9, 10, 10])
        with patch.object(cinema, 'samsung_power', AsyncMock(side_effect=powers)), patch.object(cinema.asyncio, 'sleep', AsyncMock()), patch.object(cinema.time, 'monotonic', side_effect=lambda: next(clock)):
            await cinema.turn_off_samsung(hass)
        self.assertEqual(call.await_count, 2)

    async def test_tv_in_standby_gets_no_power_command(self):
        hass, call = self.hass('on')
        with patch.object(cinema, 'samsung_power', AsyncMock(return_value='standby')):
            await cinema.turn_off_samsung(hass)
        call.assert_not_awaited()

    async def test_gives_up_after_three_attempts(self):
        hass, call = self.hass('on')
        clock = iter(range(0, 1000, 9))
        with patch.object(cinema, 'samsung_power', AsyncMock(return_value='on')), patch.object(cinema.asyncio, 'sleep', AsyncMock()), patch.object(cinema.time, 'monotonic', side_effect=lambda: next(clock)):
            with self.assertRaisesRegex(RuntimeError, 'samsung-off-not-confirmed'):
                await cinema.turn_off_samsung(hass)
        self.assertEqual(call.await_count, 3)


class StopTimingTests(unittest.IsolatedAsyncioTestCase):
    """After the run the STOP goes out right away; nothing is awaited in between."""
    async def test_stop_follows_the_run_without_waiting(self):
        screen_module = sys.modules['cinema.screen']
        states = {'contact': 'off'}
        def get_state(entity):
            if entity == screen_module.CONTACT: return types.SimpleNamespace(state=states['contact'], attributes={})
            if entity == 'sensor.battery': return types.SimpleNamespace(state='80')
            return types.SimpleNamespace(state='on')
        times = []
        async def service(_domain, _action, data, **_kwargs):
            times.append((data['command'], time.monotonic()))
            states['contact'] = 'on'
        hass = types.SimpleNamespace(states=types.SimpleNamespace(get=get_state), services=types.SimpleNamespace(async_call=service))
        guard = screen_module.ScreenGuard(hass, {'battery_entity': 'sensor.battery', 'remote_entity': 'remote.broadlink', 'duration': 0.3, 'up': 'UP', 'stop': 'STOP'})
        started = time.monotonic()
        with patch.object(screen_module, 'STOP_GAP', 0):
            await guard.open_if_closed()
        stops = [t for command, t in times if command == 'b64:STOP']
        self.assertEqual(len(stops), screen_module.STOP_BURST)
        self.assertLess(stops[0] - started, 0.45)
        self.assertFalse(guard.moving)


class PresenceTests(unittest.IsolatedAsyncioTestCase):
    def test_payload(self):
        on = types.SimpleNamespace(state='on')
        self.assertEqual(cinema.presence_payload('keuken', on, 1000.4, 2000.9), {'kind': 'presence', 'room': 'keuken', 'present': True, 'since': 1000, 'at': 2000})
        self.assertFalse(cinema.presence_payload('keuken', types.SimpleNamespace(state='off'), 5, 6)['present'])
        for state in (None, types.SimpleNamespace(state='unavailable'), types.SimpleNamespace(state='unknown')):
            payload = cinema.presence_payload('keuken', state, 5, 6)
            self.assertIsNone(payload['present'])
            self.assertIsNone(payload['since'])

    def test_payload_never_parses_as_playback(self):
        # The app's parsePlayback needs a sessionId, mediaType and streamFingerprint: a presence row has none.
        payload = cinema.presence_payload('keuken', types.SimpleNamespace(state='on'), 1, 2)
        self.assertFalse({'sessionId', 'mediaType', 'streamFingerprint', 'state'} & set(payload))

    async def test_change_and_heartbeat_publish_one_row_per_room(self):
        writes, created = [], []
        class Response:
            status = 200
            async def __aenter__(self): return self
            async def __aexit__(self, *_args): pass
            async def json(self): return {}
        class Session:
            def post(self, url, **kwargs):
                writes.extend(kwargs['json']['steps'])
                return Response()
        changed = datetime.datetime(2026, 11, 29, 12, 0, tzinfo=datetime.timezone.utc)
        sensor = {'state': 'off'}
        def get_state(entity):
            if entity == cinema.PRESENCE_ROOMS['keuken']: return types.SimpleNamespace(state=sensor['state'], last_changed=changed)
            return None
        background = []
        hass = types.SimpleNamespace(session=Session(), states=types.SimpleNamespace(get=get_state), services=types.SimpleNamespace(async_call=AsyncMock(), async_register=lambda *_: None), bus=types.SimpleNamespace(async_listen_once=lambda *_: None, async_listen=lambda *_: lambda: None))
        hass.async_create_background_task = lambda coroutine, name: background.append((name, coroutine)) or types.SimpleNamespace(cancel=lambda: None)
        hass.async_create_task = lambda coroutine: created.append(coroutine)
        contact_listeners.clear()
        await cinema.async_setup(hass, {'shoppinglist_cinema': {'token': 'scoped', 'bridge_id': 'bridge', 'projector_host': '192.168.1.1', 'cinema_scene': 'scene.cinema', 'owner_id': 'owner'}})
        heartbeat = next(c for n, c in background if 'presence' in n)
        for n, c in background:
            if c is not heartbeat: c.close()
        with patch.object(cinema.asyncio, 'sleep', AsyncMock(side_effect=asyncio.CancelledError)):
            with self.assertRaises(asyncio.CancelledError): await heartbeat
        self.assertEqual(len(writes), 1)
        op, namespace, record, fields = writes[0]
        self.assertEqual((op, namespace, record), ('update', 'cinemaPlayback', cinema.companion_id('owner:presence:keuken')))
        self.assertNotEqual(record, 'bridge')
        self.assertEqual(fields['ownerId'], 'owner')
        self.assertEqual(fields['payload']['present'], False)
        self.assertEqual(fields['payload']['since'], int(changed.timestamp() * 1000))
        entities, listener = next((e, l) for e, l in contact_listeners if cinema.PRESENCE_ROOMS['keuken'] in e)
        # An attribute-only update is not a change; a real one publishes at once.
        listener(types.SimpleNamespace(data={'entity_id': entities[0], 'old_state': types.SimpleNamespace(state='off'), 'new_state': types.SimpleNamespace(state='off')}))
        self.assertEqual(created, [])
        sensor['state'] = 'on'
        listener(types.SimpleNamespace(data={'entity_id': entities[0], 'old_state': types.SimpleNamespace(state='off'), 'new_state': types.SimpleNamespace(state='on')}))
        self.assertEqual(len(created), 1)
        await created[0]
        self.assertTrue(writes[-1][3]['payload']['present'])

    async def test_no_owner_writes_nothing(self):
        posted = []
        hass = types.SimpleNamespace(session=types.SimpleNamespace(post=lambda *a, **k: posted.append(a)), states=types.SimpleNamespace(get=lambda _: None), services=types.SimpleNamespace(async_call=AsyncMock(), async_register=lambda *_: None), bus=types.SimpleNamespace(async_listen_once=lambda *_: None, async_listen=lambda *_: lambda: None))
        background = []
        hass.async_create_background_task = lambda coroutine, name: background.append((name, coroutine)) or types.SimpleNamespace(cancel=lambda: None)
        await cinema.async_setup(hass, {'shoppinglist_cinema': {'token': 'scoped', 'bridge_id': 'bridge', 'projector_host': '192.168.1.1', 'cinema_scene': 'scene.cinema'}})
        heartbeat = next(c for n, c in background if 'presence' in n)
        for n, c in background:
            if c is not heartbeat: c.close()
        with patch.object(cinema.asyncio, 'sleep', AsyncMock(side_effect=asyncio.CancelledError)):
            with self.assertRaises(asyncio.CancelledError): await heartbeat
        self.assertEqual(posted, [])

class CommuteTests(unittest.IsolatedAsyncioTestCase):
    def test_payload(self):
        p = cinema.commute_payload({'person': 'Kristof', 'state': 'onderweg', 'from': 'KBC Leuven', 'departed_at': 1795000000.5, 'eta': 1795002400, 'minutes': 39.6}, 1795000001234)
        self.assertEqual(p, {'kind': 'commute', 'person': 'kristof', 'state': 'onderweg', 'from': 'KBC Leuven', 'departedAt': 1795000000500, 'eta': 1795002400000, 'minutes': 40, 'at': 1795000001234})
        self.assertEqual(cinema.commute_payload({'person': 'kristof', 'state': 'thuis'}, 5)['eta'], None)
        for bad in (None, {}, {'person': 'kristof', 'state': 'weg'}, {'person': 'x y', 'state': 'thuis'}, {'state': 'thuis'}):
            self.assertIsNone(cinema.commute_payload(bad, 5))
        self.assertIsNone(cinema.commute_payload({'person': 'kristof', 'state': 'onderweg', 'minutes': 9999, 'eta': 'nope'}, 5)['minutes'])

    def test_payload_never_parses_as_playback(self):
        payload = cinema.commute_payload({'person': 'kristof', 'state': 'onderweg'}, 1)
        self.assertFalse({'sessionId', 'mediaType', 'streamFingerprint'} & set(payload))

    async def test_event_writes_one_row_per_person(self):
        writes, created, listeners = [], [], {}
        class Response:
            status = 200
            async def __aenter__(self): return self
            async def __aexit__(self, *_args): pass
            async def json(self): return {}
        class Session:
            def post(self, url, **kwargs):
                writes.extend(kwargs['json']['steps'])
                return Response()
        hass = types.SimpleNamespace(session=Session(), states=types.SimpleNamespace(get=lambda _: None), services=types.SimpleNamespace(async_call=AsyncMock(), async_register=lambda *_: None), bus=types.SimpleNamespace(async_listen_once=lambda *_: None, async_listen=lambda name, fn: listeners.setdefault(name, fn) and (lambda: None)))
        background = []
        hass.async_create_background_task = lambda coroutine, name: background.append((name, coroutine)) or types.SimpleNamespace(cancel=lambda: None)
        hass.async_create_task = lambda coroutine: created.append(coroutine)
        await cinema.async_setup(hass, {'shoppinglist_cinema': {'token': 'scoped', 'bridge_id': 'bridge', 'projector_host': '192.168.1.1', 'cinema_scene': 'scene.cinema', 'owner_id': 'owner'}})
        for _n, c in background: c.close()
        listener = listeners[cinema.COMMUTE_EVENT]
        self.assertTrue(getattr(listener, 'is_hass_callback', False))
        listener(types.SimpleNamespace(data={'person': 'kristof', 'state': 'onderweg', 'eta': 1795002400, 'minutes': 40}))
        listener(types.SimpleNamespace(data={'person': 'kristof', 'state': 'nonsense'}))
        for c in created: await c
        self.assertEqual(len(writes), 1)
        op, namespace, record, fields = writes[0]
        self.assertEqual((op, namespace, record), ('update', 'cinemaPlayback', cinema.companion_id('owner:commute:kristof')))
        self.assertEqual((fields['ownerId'], fields['bridgeId'], fields['payload']['state']), ('owner', 'bridge', 'onderweg'))

class DoorbellTests(unittest.IsolatedAsyncioTestCase):
    def test_ring_detection(self):
        st = lambda state, kind='ring': types.SimpleNamespace(state=state, attributes={'event_type': kind})
        self.assertTrue(cinema.is_ring(st('2026-11-30T19:00:00'), st('2026-11-30T19:05:00')))
        self.assertTrue(cinema.is_ring(st('unknown'), st('2026-11-30T19:05:00')))
        for old, new in ((None, st('x')), (st('unavailable'), st('x')), (st('x'), st('x')), (st('x'), st('unknown')), (st('x'), st('y', 'other'))):
            self.assertFalse(cinema.is_ring(old, new))

    def test_offer_parsing(self):
        sdp = 'v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\n'
        b64 = base64.urlsafe_b64encode(sdp.encode()).decode().rstrip('=')
        self.assertEqual(cinema.parse_offer(f'doorbell-offer:2:abcdef12-3456:{b64}'), (2, 'abcdef12-3456', None, sdp))
        self.assertEqual(cinema.parse_offer(f'doorbell-offer:0:abcdef12-3456:achtertuin_camera_puddy:{b64}'), (0, 'abcdef12-3456', 'achtertuin_camera_puddy', sdp))
        for bad in ('cinema', f'doorbell-offer:0:abcdef12:Voor.deur:{b64}', f'doorbell-offer:0:abcdef12:a:b:{b64}', 'doorbell-offer:9:abcdef12:' + b64, 'doorbell-offer:1:x:' + b64, 'doorbell-offer:1:abcdef12:!!!',
                    'doorbell-offer:1:abcdef12:' + base64.urlsafe_b64encode(b'hello').decode(), None):
            self.assertIsNone(cinema.parse_offer(bad))

    def test_payload_is_not_playback(self):
        payload = cinema.doorbell_payload('voordeur', 1795000000000)
        self.assertEqual(payload, {'kind': 'doorbell', 'camera': 'voordeur', 'at': 1795000000000})
        self.assertFalse({'sessionId', 'mediaType', 'streamFingerprint'} & set(payload))

    def test_answer_messages(self):
        self.assertEqual(cinema.answer_from(types.SimpleNamespace(answer='v=0 answer')), ('answer', 'v=0 answer'))
        WebRTCError = type('WebRTCError', (), {'code': 'webrtc_offer_failed', 'message': 'no'})
        self.assertEqual(cinema.answer_from(WebRTCError()), ('error', 'webrtc_offer_failed'))
        self.assertIsNone(cinema.answer_from(types.SimpleNamespace(candidate='a=candidate')))

    def test_swipe_moves_parse(self):
        self.assertEqual(cinema.parse_move('camera-move:cam_pt2_mainstream:left'), ('camera.cam_pt2_mainstream', {'pan': 'LEFT', 'move_mode': 'RelativeMove', 'distance': 0.12, 'speed': 0.6}))
        self.assertEqual(cinema.parse_move('camera-move:cam_pt2_mainstream:up')[1]['tilt'], 'UP')
        for bad in ('camera-move:cam_pt2_mainstream:spin', 'camera-move:Cam.PT2:left', 'camera-move:a:b:left', 'doorbell-offer:0:x:y', None):
            self.assertIsNone(cinema.parse_move(bad))
        self.assertTrue(cinema.is_camera_command('camera-move:cam_pt2_mainstream:left'))
        self.assertTrue(cinema.is_camera_command('doorbell-offer:0:abcdef12:x'))
        self.assertFalse(cinema.is_camera_command('cinema'))

    def test_go2rtc_candidates_join_the_answer(self):
        Init = types.SimpleNamespace
        host = cinema.candidate_from(Init(candidate=Init(candidate='candidate:1 1 udp 2130706431 192.168.132.211 8555 typ host', sdp_mid='0', sdp_m_line_index=0)))
        self.assertEqual(host, ('a=candidate:1 1 udp 2130706431 192.168.132.211 8555 typ host', 0, '0'))
        video = cinema.candidate_from(Init(candidate=Init(candidate='a=candidate:2 1 tcp 1 192.168.132.211 8555 typ host', sdp_mid='1', sdp_m_line_index=None)))
        self.assertIsNone(cinema.candidate_from(Init(answer='v=0')))
        self.assertIsNone(cinema.candidate_from(Init(candidate=Init(candidate='bad\r\na=x', sdp_mid=None, sdp_m_line_index=None))))
        answer = 'v=0\r\na=group:BUNDLE 0 1\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=mid:0\r\nm=video 9 UDP/TLS/RTP/SAVPF 100\r\na=mid:1\r\n'
        out = cinema.with_candidates(answer, [host, video, host])
        self.assertEqual(out, 'v=0\r\na=group:BUNDLE 0 1\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=mid:0\r\n' + host[0] + '\r\nm=video 9 UDP/TLS/RTP/SAVPF 100\r\na=mid:1\r\n' + video[0] + '\r\n')
        self.assertEqual(cinema.with_candidates(answer, []), answer)

    async def test_ring_then_video_handshake(self):
        writes, created, background = [], [], []
        sdp = 'v=0\r\noffer\r\n'
        command = {'id': 'cmd-1', 'action': 'doorbell-offer:1:session-0001:' + base64.urlsafe_b64encode(sdp.encode()).decode(), 'createdAt': 1, 'expiresAt': time.time() * 1000 + 20000, 'state': 'pending'}
        queries = [0]
        class Response:
            status = 200
            def __init__(self, body): self.body = body
            async def __aenter__(self): return self
            async def __aexit__(self, *_args): pass
            async def json(self): return self.body
        class Session:
            def post(self, url, **kwargs):
                if url.endswith('/query'):
                    queries[0] += 1
                    return Response({'projectorCommands': [command] if queries[0] == 1 else []})
                writes.extend(kwargs['json']['steps'])
                return Response({})
        offers, closed = [], []
        class Camera:
            async def async_handle_async_webrtc_offer(self, offer, session, send):
                offers.append((offer, session))
                send(types.SimpleNamespace(candidate='ignored'))
                send(types.SimpleNamespace(answer='v=0\r\nanswer\r\n'))
            def close_webrtc_session(self, session): closed.append(session)
        camera = Camera()
        hass = types.SimpleNamespace(session=Session(), data={'entity_components': {'camera': types.SimpleNamespace(get_entity=lambda e: camera if e == 'camera.voordeur_voordeur' else None)}},
                                     states=types.SimpleNamespace(get=lambda _: None), services=types.SimpleNamespace(async_call=AsyncMock(), async_register=lambda *_: None),
                                     bus=types.SimpleNamespace(async_listen_once=lambda *_: None, async_listen=lambda *_: (lambda: None)))
        hass.async_create_background_task = lambda coroutine, name: background.append((name, coroutine)) or types.SimpleNamespace(cancel=lambda: None)
        hass.async_create_task = lambda coroutine: created.append(coroutine)
        contact_listeners.clear()
        await cinema.async_setup(hass, {'shoppinglist_cinema': {'token': 'scoped', 'bridge_id': 'bridge', 'projector_host': '192.168.1.1', 'cinema_scene': 'scene.cinema', 'owner_id': 'owner'}})
        listener = next(fn for entities, fn in contact_listeners if entities == ['event.voordeur_voordeur_chime'])
        for _n, c in background: c.close()
        background.clear()
        st = lambda state: types.SimpleNamespace(state=state, attributes={'event_type': 'ring'})
        listener(types.SimpleNamespace(data={'entity_id': 'event.voordeur_voordeur_chime', 'old_state': st('a'), 'new_state': st('b')}))
        await created.pop(0)
        ring = [w for w in writes if w[1] == 'cinemaPlayback']
        self.assertEqual(ring[0][2], cinema.companion_id('owner:doorbell'))
        self.assertEqual(ring[0][3]['payload']['kind'], 'doorbell')
        name, loop = background[0]
        self.assertEqual(name, 'ShoppingList camera video')
        task = asyncio.ensure_future(loop)
        for _ in range(40):
            await asyncio.sleep(0.05)
            for c in list(created):
                created.remove(c)
                await c
            if any(w[1] == 'cinemaCompanionData' for w in writes):
                break
        task.cancel()
        with self.assertRaises(asyncio.CancelledError):
            await task
        self.assertEqual(offers, [(sdp, 'session-0001')])
        answer = next(w for w in writes if w[1] == 'cinemaCompanionData')
        self.assertEqual(answer[2], cinema.companion_id('owner:doorbell-answer:1'))
        self.assertEqual((answer[3]['key'], answer[3]['payload']['sessionId'], answer[3]['payload']['sdp']), ('owner:doorbell-answer:1', 'session-0001', 'v=0\r\nanswer\r\n'))
        states = [w[3]['state'] for w in writes if w[1] == 'projectorCommands']
        self.assertEqual(states, ['claimed', 'sent'])
        self.assertEqual(closed, ['session-0001'])

    async def test_dashboard_camera_opens_the_offer_loop(self):
        background = []
        sdp = 'v=0\r\noffer\r\n'
        offer = {'id': 'cmd-2', 'action': 'doorbell-offer:0:session-0002:achtertuin_camera_puddy:' + base64.urlsafe_b64encode(sdp.encode()).decode(), 'createdAt': 1, 'expiresAt': time.time() * 1000 + 20000, 'state': 'pending'}
        class Response:
            status = 200
            def __init__(self, body): self.body = body
            async def __aenter__(self): return self
            async def __aexit__(self, *_args): pass
            async def json(self): return self.body
        class Session:
            def post(self, url, **kwargs):
                if url.endswith('/query'):
                    return Response({'projectorBridges': [{'id': 'bridge', 'enabled': True}], 'projectorCommands': [offer]})
                return Response({})
        hass = types.SimpleNamespace(session=Session(), data={}, states=types.SimpleNamespace(get=lambda _: None),
                                     services=types.SimpleNamespace(async_call=AsyncMock(), async_register=lambda *_: None),
                                     bus=types.SimpleNamespace(async_listen_once=lambda *_: None, async_listen=lambda *_: (lambda: None)))
        hass.async_create_background_task = lambda coroutine, name: background.append((name, coroutine)) or types.SimpleNamespace(cancel=lambda: None)
        hass.async_create_task = lambda coroutine: coroutine.close()
        contact_listeners.clear()
        await cinema.async_setup(hass, {'shoppinglist_cinema': {'token': 'scoped', 'bridge_id': 'bridge', 'projector_host': '192.168.1.1', 'cinema_scene': 'scene.cinema', 'owner_id': 'owner'}})
        worker = next(c for n, c in background if n == 'ShoppingList cinema queue')
        for n, c in list(background):
            if c is not worker: c.close()
        background.clear()
        task = asyncio.ensure_future(worker)
        for _ in range(40):
            await asyncio.sleep(0.05)
            if background: break
        task.cancel()
        with self.assertRaises(asyncio.CancelledError):
            await task
        self.assertEqual([n for n, _c in background], ['ShoppingList camera video'])
        for _n, c in background: c.close()

if __name__ == '__main__': unittest.main()

// Connect a depth camera or LiDAR for Free mode, through a Foxglove WebSocket bridge.
import { useEffect, useState } from 'react'
import { depthLink, type DepthLinkState } from '../lib/depth/foxglove'
import { measure, type Units } from '../lib/units'
import { Close, Connect } from './icons'
import { Button, Dialog, Field, Lamp, Segmented, type LampState } from './ui'

export type DepthKind = 'stereo' | 'tof'

const LAMP: Record<DepthLinkState['status'], LampState> = { off: 'off', connecting: 'info', open: 'ok', error: 'bad' }
const WORD: Record<DepthLinkState['status'], string> = { off: 'Not connected', connecting: 'Connecting', open: 'Connected', error: 'Not connected' }

export function useDepthLink() {
  const [s, setS] = useState<DepthLinkState>(depthLink.state)
  useEffect(() => depthLink.onState(setS), [])
  return s
}

export function DepthDialog({ kind, units, onKind, onClose }: { kind: DepthKind; units: Units; onKind: (k: DepthKind) => void; onClose: () => void }) {
  const s = useDepthLink()
  const [url, setUrl] = useState(() => s.url || localStorage.getItem('retwin.depthUrl') || 'ws://localhost:8765')
  const on = s.status === 'open' || s.status === 'connecting'
  const connect = () => { localStorage.setItem('retwin.depthUrl', url); depthLink.connect(url) }
  return (
    <Dialog labelledBy="depth-title" className="modal" onClose={onClose}>
      <div>
        <div className="modal-head">
          <h2 id="depth-title" tabIndex={-1} data-autofocus className="text-[14px] font-semibold outline-none">Depth sensor</h2>
          <span className="flex-1" />
          <Button variant="ghost" size="sm" onClick={onClose} ariaLabel="Close"><Close /></Button>
        </div>
        <div className="max-h-[70dvh] space-y-3 overflow-y-auto px-4 py-3 text-[13px] leading-[19px]">
          <p className="text-[var(--text-2)]">
            In Free mode, a depth camera or a LiDAR gives the distance to each point of the room. Then the room map does not need you to walk to find distances, and the alignment holds better when you turn.
          </p>
          <p className="text-[var(--text-2)]">
            A browser cannot open a USB sensor. On this computer, start the sensor's ROS 2 driver and foxglove_bridge. Then connect here.
          </p>
          <Field label="Bridge address">
            <input className="field-input flex-1" value={url} onChange={(e) => setUrl(e.target.value)} disabled={on} spellCheck={false} autoComplete="off" />
          </Field>
          <div className="flex items-center gap-2">
            {on ? <Button size="sm" onClick={() => depthLink.close()}>Disconnect</Button> : <Button size="sm" variant="primary" onClick={connect}><Connect /> Connect</Button>}
            <Lamp state={LAMP[s.status]} />
            <span>{WORD[s.status]}{s.status === 'open' && s.topic ? ` · ${s.fps.toFixed(0)} images/s` : ''}</span>
          </div>
          {s.message && <p className="text-[var(--text-2)]" role="status">{s.message}</p>}
          {s.topics.length > 1 && (
            <Field label="Depth topic">
              <select className="field-input flex-1" value={s.topic ?? ''} onChange={(e) => depthLink.choose(e.target.value)}>
                {s.topics.map((t) => <option key={t.channelId} value={t.topic}>{t.topic}</option>)}
              </select>
            </Field>
          )}
          <div>
            <span className="lbl">Sensor type</span>
            <div className="mt-1">
              <Segmented<DepthKind>
                ariaLabel="Sensor type"
                value={kind}
                onChange={onKind}
                options={[
                  { value: 'stereo', label: 'Stereo', title: `Active stereo or structured light (RealSense D400, Orbbec). Error ${measure(0.005, units)} + 1% of the distance` },
                  { value: 'tof', label: 'Time of flight', title: `Time of flight or LiDAR (Azure Kinect, Livox, Ouster). Error ${measure(0.012, units)} + 0.2% of the distance` },
                ]}
              />
            </div>
          </div>
          <div className="border-t border-[var(--border)] pt-3 text-[var(--text-2)]">
            <p>
              The depth image must align with the camera that this page uses. Use the sensor's colour camera as the camera, and its depth image aligned to colour. A LiDAR with its own position on the rig is not supported yet.
            </p>
            <p className="mt-2">Example, Intel RealSense:</p>
            <pre className="mt-1 overflow-x-auto rounded border border-[var(--border)] p-2 font-mono text-[12px]">{`ros2 launch realsense2_camera rs_launch.py align_depth.enable:=true
ros2 launch foxglove_bridge foxglove_bridge_launch.xml`}</pre>
          </div>
        </div>
      </div>
    </Dialog>
  )
}

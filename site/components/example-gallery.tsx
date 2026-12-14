import { Activity, useLayoutEffect, useRef, useState } from 'react'
import { Codesandbox } from './codesandbox'
import { demoFiles, demoContentPresets, demoContentJson } from '../lib/demo-files'
import { drumFiles, shuffleDrumPattern } from '../lib/examples/drums'
import { applyShaderSettings, shaderFiles, shaderSettings, shuffleShaderSettings } from '../lib/examples/shader'
import './example-gallery.css'

const contentScroll = { intervalMs: undefined, file: 'content.json', values: demoContentPresets.map(demoContentJson) }
const themeScroll = {
  intervalMs: 5000,
  file: 'vgpu.ts',
  values: shaderSettings.map(settings => applyShaderSettings(shaderFiles['vgpu.ts'], settings)),
}

const shaderAction = { label: 'Shuffle setting', generate: shuffleShaderSettings, playback: false }

const examples = [
  { id: 'drums', files: drumFiles, focusFile: 'patterns/pocket.ts', label: 'Drum machine', editorAction: { label: 'Shuffle beat', generate: shuffleDrumPattern, playback: true } },
  { id: 'shader', files: shaderFiles, focusFile: 'vgpu.ts', label: 'Shader', editorAction: shaderAction, scrollDemo: themeScroll },
  { id: 'template', files: demoFiles, focusFile: 'content.json', label: 'CMS', editorAction: undefined, scrollDemo: contentScroll },
]

export function ExampleGallery() {
  const [active, setActive] = useState(examples[0])
  const [direction, setDirection] = useState<'next' | 'previous' | undefined>(undefined)
  const picker = useRef<HTMLDivElement>(null)
  const [indicator, setIndicator] = useState<{ left: number, top: number, width: number } | undefined>(undefined)

  useLayoutEffect(() => {
    const group = picker.current
    if (!group) return
    const place = () => {
      const button = group.querySelector<HTMLElement>('button[aria-pressed=true]')
      if (button) setIndicator({ left: button.offsetLeft, top: button.offsetTop, width: button.offsetWidth })
    }
    place()
    const observer = new ResizeObserver(place)
    observer.observe(group)
    return () => observer.disconnect()
  }, [active])

  const select = (example: typeof examples[number]) => {
    if (example === active) return
    setDirection(examples.indexOf(example) > examples.indexOf(active) ? 'next' : 'previous')
    setActive(example)
  }

  return (
    <div className="example-gallery" data-direction={direction}>
      <div ref={picker} className="example-picker" role="group" aria-label="Playground examples">
        {indicator && <span className="example-picker-indicator" aria-hidden="true"
          style={{ transform: `translate(${indicator.left}px, ${indicator.top}px)`, width: indicator.width }} />}
        {examples.map(example => (
          <button key={example.id} aria-pressed={example === active} onClick={() => select(example)}>
            {example.label}
          </button>
        ))}
      </div>
      {examples.map(example => (
        <Activity key={example.id} mode={example === active ? 'visible' : 'hidden'}>
          <div className="scroll-demo">
            <Codesandbox files={example.files} focusFile={example.focusFile}
              editorAction={example.editorAction} scrollDemo={example.scrollDemo} />
          </div>
        </Activity>
      ))}
    </div>
  )
}

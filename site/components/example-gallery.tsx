import { Activity, useState } from 'react'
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
  return (
    <div className="example-gallery">
      <div className="example-picker" role="group" aria-label="Playground examples">
        {examples.map(example => (
          <button key={example.id} aria-pressed={example === active} onClick={() => setActive(example)}>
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

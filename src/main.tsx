import { render } from 'preact';
import { App } from './ui/App';
import './ui/styles.css';
import { initTheme } from './ui/theme';

import { pastePicture } from './ui/uploads';

document.addEventListener('paste', pastePicture);
initTheme();

render(<App />, document.getElementById('app')!);

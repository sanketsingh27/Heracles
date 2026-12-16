import { createRoot } from 'react-dom/client';
import { Dashboard } from './dashboard';
import '../styles/globals.css';
import './dashboard.css';

const root = document.querySelector('#root');
if (!root) throw new Error('Missing dashboard root.');
createRoot(root).render(<Dashboard />);

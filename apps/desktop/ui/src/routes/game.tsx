import { createFileRoute } from '@tanstack/react-router';
import { GameFolderPage } from '@/features/game/GameFolderPage';

export const Route = createFileRoute('/game')({ component: GameFolderPage });

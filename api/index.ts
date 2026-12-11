import 'dotenv/config';
import {
  handleVercelRequest,
  type VercelLikeRequest,
  type VercelLikeResponse,
} from '../src/server/vercelHandler.ts';

export default async function handler(
  req: VercelLikeRequest,
  res: VercelLikeResponse
): Promise<void> {
  await handleVercelRequest(req, res);
}

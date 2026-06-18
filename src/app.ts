import express, { Express } from 'express';
import path from 'path';
import swaggerUi from 'swagger-ui-express';
import yaml from 'yamljs';
import routes from './routes';
import { errorHandler } from './middleware/errorHandler';

export function createApp(): Express {
  const app = express();

  app.use(express.json());

  const openapiDocument = yaml.load(path.join(__dirname, '..', 'docs', 'openapi.yaml'));
  app.use('/docs', swaggerUi.serve, swaggerUi.setup(openapiDocument));

  app.use('/api', routes);

  app.get('/health', (_req, res) => res.status(200).json({ status: 'ok' }));

  app.use(errorHandler);

  return app;
}

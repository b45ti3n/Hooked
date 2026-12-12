import { Test, TestingModule } from '@nestjs/testing';
import { CatalogController } from './catalog.controller.js';
import { CatalogService } from './catalog.service.js';

describe('CatalogController', () => {
  let catalogController: CatalogController;

  beforeEach(async () => {
    const app: TestingModule = await Test.createTestingModule({
      controllers: [CatalogController],
      providers: [CatalogService],
    }).compile();

    catalogController = app.get<CatalogController>(CatalogController);
  });

  describe('GET /catalog', () => {
    it('returns the catalog with its version, services and operators', () => {
      const catalog = catalogController.getCatalog();

      expect(catalog.version).toBe('1.0.0');
      expect(catalog.services.map((s) => s.id)).toEqual([
        'timer',
        'discord',
        'github',
        'gmail',
      ]);
      expect(catalog.conditionOperators).toHaveLength(9);
    });
  });
});

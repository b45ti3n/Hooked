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

      expect(catalog.version).toBe('1.1.0');
      expect(catalog.services.map((s) => s.id)).toEqual([
        'timer',
        'discord',
        'github',
        'gmail',
      ]);
      expect(catalog.conditionOperators).toHaveLength(9);
    });

    it('gives every service an icon the clients can show as an image', () => {
      for (const { icon } of catalogController.getCatalog().services) {
        // An SVG shown through a data URL needs its namespace, and must stay inert.
        expect(icon.svg).toMatch(
          /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"[^>]*>.*<\/svg>$/s,
        );
        expect(icon.svg).not.toMatch(/<script|\son\w+=|href=/i);
        expect(icon.color).toMatch(/^#[0-9a-f]{6}$/i);
      }
    });
  });
});

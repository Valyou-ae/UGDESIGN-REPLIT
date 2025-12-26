-- Migration: Add object storage support to generated_images table
-- This migration adds columns to track whether images are stored in the database or object storage (R2/S3)

-- Add storage_url column to store the public URL of images in object storage
ALTER TABLE generated_images ADD COLUMN IF NOT EXISTS storage_url TEXT;

-- Add storage_type column to track where the image is stored
ALTER TABLE generated_images ADD COLUMN IF NOT EXISTS storage_type VARCHAR(50) DEFAULT 'database';

-- Add index for faster queries filtering by storage type
CREATE INDEX IF NOT EXISTS idx_generated_images_storage_type ON generated_images(storage_type);

-- Update statistics for query planner
ANALYZE generated_images;

-- Display migration summary
DO $$
DECLARE
  total_images INTEGER;
  database_images INTEGER;
  object_images INTEGER;
BEGIN
  SELECT COUNT(*) INTO total_images FROM generated_images;
  SELECT COUNT(*) INTO database_images FROM generated_images WHERE storage_type = 'database' OR storage_type IS NULL;
  SELECT COUNT(*) INTO object_images FROM generated_images WHERE storage_type = 'object';
  
  RAISE NOTICE '';
  RAISE NOTICE 'Migration complete!';
  RAISE NOTICE '';
  RAISE NOTICE 'Image Storage Summary:';
  RAISE NOTICE '  Total images: %', total_images;
  RAISE NOTICE '  Database storage: %', database_images;
  RAISE NOTICE '  Object storage: %', object_images;
  RAISE NOTICE '';
  RAISE NOTICE 'Next steps:';
  RAISE NOTICE '  1. Deploy new application code with R2 integration';
  RAISE NOTICE '  2. Run migration script: npm run migrate:images';
  RAISE NOTICE '  3. Monitor migration progress in logs';
  RAISE NOTICE '';
END $$;

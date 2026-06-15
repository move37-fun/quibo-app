-- ============================================================================
-- WANDR TEST DATA GENERATOR
-- ============================================================================
-- This script creates 20 fake guides with realistic data for testing
-- Includes: Users, Categories, POIs, Guides, Waypoints, Photos, and Ratings
--
-- USAGE: Run this entire script in your Supabase SQL Editor
-- WARNING: This will DELETE existing test data first!
-- ============================================================================

-- ============================================================================
-- STEP 1: CLEAN UP EXISTING TEST DATA (in correct order for FK constraints)
-- ============================================================================

-- Delete in reverse order of dependencies
DELETE FROM guide_ratings WHERE guide_id IN (SELECT id FROM guides WHERE user_id IN (
  SELECT id FROM profiles WHERE email LIKE '%@wandrtest.com'
));

DELETE FROM guide_saves WHERE guide_id IN (SELECT id FROM guides WHERE user_id IN (
  SELECT id FROM profiles WHERE email LIKE '%@wandrtest.com'
));

DELETE FROM guide_photos WHERE guide_id IN (SELECT id FROM guides WHERE user_id IN (
  SELECT id FROM profiles WHERE email LIKE '%@wandrtest.com'
));

DELETE FROM guide_waypoints WHERE guide_id IN (SELECT id FROM guides WHERE user_id IN (
  SELECT id FROM profiles WHERE email LIKE '%@wandrtest.com'
));

DELETE FROM guide_categories WHERE guide_id IN (SELECT id FROM guides WHERE user_id IN (
  SELECT id FROM profiles WHERE email LIKE '%@wandrtest.com'
));

DELETE FROM guide_translations WHERE guide_id IN (SELECT id FROM guides WHERE user_id IN (
  SELECT id FROM profiles WHERE email LIKE '%@wandrtest.com'
));

DELETE FROM guides WHERE user_id IN (
  SELECT id FROM profiles WHERE email LIKE '%@wandrtest.com'
);

DELETE FROM pois WHERE created_by IN (
  SELECT id FROM profiles WHERE email LIKE '%@wandrtest.com'
);

DELETE FROM profiles WHERE email LIKE '%@wandrtest.com';

-- Note: We can't delete from auth.users directly, but the profiles are the main concern
-- If you need to clean auth.users, do it manually in the Authentication section

-- ============================================================================
-- STEP 2: CREATE TEST USERS
-- ============================================================================

-- IMPORTANT: We need to create users in auth.users first, then profiles
-- Since we can't directly insert into auth.users via SQL (it's managed by Supabase Auth),
-- we have two options:

-- OPTION 1: Use your own user ID (RECOMMENDED FOR QUICK TESTING)
-- If you're already signed in, use your user ID for test data
-- Uncomment and replace with your actual user ID from auth.users:
DO $$
DECLARE
  your_user_id uuid := 'e86055be-72e1-453d-b0f4-2c54b8beb5fc'; -- Replace with your actual user ID
BEGIN
  -- Update existing profile or insert if it doesn't exist
  -- This uses UPSERT to avoid duplicate key errors
  INSERT INTO profiles (id, email, username, display_name, first_name, last_name, profile_picture, description, guide_count)
  VALUES (your_user_id, 'test.user@wandrtest.com', 'test_user', 'Test User', 'Test', 'User', 
    'https://i.pravatar.cc/150?img=1', 'Test user for guide creation', 0)
  ON CONFLICT (id) DO UPDATE SET
    email = EXCLUDED.email,
    username = EXCLUDED.username,
    display_name = EXCLUDED.display_name,
    first_name = EXCLUDED.first_name,
    last_name = EXCLUDED.last_name,
    profile_picture = EXCLUDED.profile_picture,
    description = EXCLUDED.description,
    updated_at = NOW();
END $$;

-- OPTION 2: Temporarily disable FK constraint (USE WITH CAUTION)
-- This allows us to create test profiles without auth.users entries
-- WARNING: This is for testing only! Re-enable constraint after inserting test data.
-- NOTE: OPTION 2 is commented out if you're using OPTION 1

-- -- Disable the foreign key constraint temporarily
-- ALTER TABLE profiles DROP CONSTRAINT IF EXISTS profiles_id_fkey;

-- -- Create 5 test users (guide creators)
-- -- Note: These UUIDs are random but won't exist in auth.users (testing only!)

-- INSERT INTO profiles (id, email, username, display_name, first_name, last_name, profile_picture, description, guide_count)
-- VALUES
--   (gen_random_uuid(), 'maria.rodriguez@wandrtest.com', 'maria_bcn', 'Maria Rodriguez', 'Maria', 'Rodriguez', 
--    'https://i.pravatar.cc/150?img=1', 'Barcelona local and architecture enthusiast. Love showing visitors the hidden gems of my city!', 0),
--   
--   (gen_random_uuid(), 'jean.dupont@wandrtest.com', 'jean_paris', 'Jean Dupont', 'Jean', 'Dupont',
--    'https://i.pravatar.cc/150?img=12', 'Parisian tour guide with 10 years of experience. Passionate about history and gastronomy.', 0),
--   
--   (gen_random_uuid(), 'marco.rossi@wandrtest.com', 'marco_roma', 'Marco Rossi', 'Marco', 'Rossi',
--    'https://i.pravatar.cc/150?img=33', 'Rome is my passion! Let me show you the eternal city beyond the tourist traps.', 0),
--   
--   (gen_random_uuid(), 'emily.chen@wandrtest.com', 'emily_explorer', 'Emily Chen', 'Emily', 'Chen',
--    'https://i.pravatar.cc/150?img=5', 'World traveler and photographer. Creating guides for the cities I love.', 0),
--   
--   (gen_random_uuid(), 'james.smith@wandrtest.com', 'james_london', 'James Smith', 'James', 'Smith',
--    'https://i.pravatar.cc/150?img=15', 'London-based historian and walking tour guide. Specializing in Victorian and medieval history.', 0);

-- -- Re-enable the foreign key constraint
-- ALTER TABLE profiles ADD CONSTRAINT profiles_id_fkey 
--   FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE;

-- ============================================================================
-- STEP 3: CREATE/ENSURE CATEGORIES
-- ============================================================================

-- Insert categories if they don't exist
INSERT INTO categories (name, icon, color, description, sort_order, is_active)
VALUES
  ('Historical', 'castle', '#8B4513', 'Historical sites and landmarks', 1, true),
  ('Food & Drink', 'food', '#FF6347', 'Culinary tours and local cuisine', 2, true),
  ('Architecture', 'domain', '#4169E1', 'Architectural marvels and design', 3, true),
  ('Nature & Parks', 'tree', '#228B22', 'Parks, gardens, and natural spaces', 4, true),
  ('Art & Culture', 'palette', '#9370DB', 'Museums, galleries, and cultural sites', 5, true),
  ('Shopping', 'shopping', '#FFD700', 'Markets, boutiques, and shopping districts', 6, true),
  ('Nightlife', 'glass-cocktail', '#FF1493', 'Bars, clubs, and evening entertainment', 7, true),
  ('Family Friendly', 'human-male-child', '#87CEEB', 'Activities suitable for families with children', 8, true)
ON CONFLICT (name) DO NOTHING;

-- ============================================================================
-- STEP 4: CREATE PLACES (reusable locations) WITH REAL COORDINATES
-- ============================================================================

-- Get the test user ID for all insertions
DO $$
DECLARE
  test_user_id uuid;
BEGIN
  SELECT id INTO test_user_id FROM profiles WHERE email = 'test.user@wandrtest.com' LIMIT 1;
  
  -- Barcelona POIs
  INSERT INTO pois (name, description, latitude, longitude, created_by)
  VALUES 
    ('Sagrada Familia', 'Gaudí''s masterpiece basilica, still under construction after 140+ years', 41.4036, 2.1744, test_user_id),
    ('Park Güell', 'Colorful mosaic park designed by Antoni Gaudí', 41.4145, 2.1527, test_user_id),
    ('La Rambla', 'Famous tree-lined pedestrian street in central Barcelona', 41.3781, 2.1770, test_user_id),
    ('Gothic Quarter', 'Medieval neighborhood with narrow streets and historic buildings', 41.3833, 2.1769, test_user_id),
    
    -- Paris POIs
    ('Eiffel Tower', 'Iconic iron lattice tower, symbol of Paris', 48.8584, 2.2945, test_user_id),
    ('Louvre Museum', 'World''s largest art museum and historic monument', 48.8606, 2.3376, test_user_id),
    ('Notre-Dame Cathedral', 'Medieval Catholic cathedral, a masterpiece of French Gothic architecture', 48.8530, 2.3499, test_user_id),
    ('Montmartre', 'Historic hilltop neighborhood known for Sacré-Cœur and artistic heritage', 48.8867, 2.3431, test_user_id),
    
    -- Rome POIs
    ('Colosseum', 'Ancient Roman amphitheater, largest ever built', 41.8902, 12.4922, test_user_id),
    ('Trevi Fountain', 'Baroque fountain, the largest in Rome', 41.9009, 12.4833, test_user_id),
    ('Vatican Museums', 'Museums displaying works from the papal collection', 41.9064, 12.4536, test_user_id),
    ('Pantheon', 'Former Roman temple, now a church, with iconic dome', 41.8986, 12.4768, test_user_id),
    
    -- London POIs
    ('Tower of London', 'Historic castle and former royal palace', 51.5081, -0.0759, test_user_id),
    ('British Museum', 'Museum dedicated to human history, art and culture', 51.5194, -0.1270, test_user_id),
    ('Big Ben', 'Iconic clock tower at the Palace of Westminster', 51.5007, -0.1246, test_user_id),
    
    -- New York POIs
    ('Central Park', 'Massive urban park in Manhattan', 40.7829, -73.9654, test_user_id),
    ('Statue of Liberty', 'Iconic statue on Liberty Island', 40.6892, -74.0445, test_user_id),
    ('Brooklyn Bridge', 'Historic suspension bridge connecting Manhattan and Brooklyn', 40.7061, -73.9969, test_user_id);
END $$;

-- ============================================================================
-- STEP 5: CREATE 20 GUIDES WITH REALISTIC DATA
-- ============================================================================

-- All guides created by the test user
INSERT INTO guides (user_id, title, description, is_public, duration_min, default_lang)
SELECT id, 'Gaudí''s Architectural Masterpieces', 
  'Explore the stunning works of Antoni Gaudí, from Sagrada Familia to Park Güell. A journey through modernist architecture that will leave you breathless.',
  true, 180, 'en' FROM profiles WHERE email = 'test.user@wandrtest.com'
UNION ALL
SELECT id, 'Gothic Quarter Historical Walk',
  'Wander through medieval streets and discover the rich history of Barcelona''s oldest neighborhood. Perfect for history enthusiasts!',
  true, 120, 'en' FROM profiles WHERE email = 'test.user@wandrtest.com'
UNION ALL
SELECT id, 'Barcelona Beach & Seafood Tour',
  'Experience Barcelona''s beach culture and taste the freshest seafood in local restaurants along the Mediterranean coast.',
  true, 150, 'en' FROM profiles WHERE email = 'test.user@wandrtest.com'
UNION ALL
SELECT id, 'Tapas Crawl in El Born',
  'Visit 5 authentic tapas bars in the trendy El Born neighborhood. Taste traditional Catalan dishes and local wines.',
  true, 90, 'en' FROM profiles WHERE email = 'test.user@wandrtest.com'
UNION ALL
SELECT id, 'Montjuïc Sunset Views',
  'Climb Montjuïc hill for panoramic views of Barcelona. Visit the castle and stay for a magical sunset over the city.',
  true, 120, 'en' FROM profiles WHERE email = 'test.user@wandrtest.com'
UNION ALL
SELECT id, 'Shopping on Passeig de Gràcia',
  'Discover luxury boutiques and unique local shops along Barcelona''s most elegant avenue. Architecture and shopping combined!',
  true, 90, 'en' FROM profiles WHERE email = 'test.user@wandrtest.com'
UNION ALL
SELECT id, 'Classic Paris in a Day',
  'Visit the Eiffel Tower, Louvre, and Notre-Dame. The essential Paris experience for first-time visitors.',
  true, 240, 'en' FROM profiles WHERE email = 'test.user@wandrtest.com'
UNION ALL
SELECT id, 'Montmartre Artist Trail',
  'Follow in the footsteps of Picasso, Van Gogh, and Toulouse-Lautrec through the charming streets of Montmartre.',
  true, 150, 'en' FROM profiles WHERE email = 'test.user@wandrtest.com'
UNION ALL
SELECT id, 'Latin Quarter & Saint-Germain',
  'Explore the intellectual heart of Paris with its bookshops, cafes, and historic university buildings.',
  true, 120, 'en' FROM profiles WHERE email = 'test.user@wandrtest.com'
UNION ALL
SELECT id, 'Parisian Bakery Tour',
  'Taste the finest croissants, baguettes, and pastries from award-winning boulangeries across Paris.',
  true, 90, 'en' FROM profiles WHERE email = 'test.user@wandrtest.com'
UNION ALL
SELECT id, 'Seine River Evening Stroll',
  'Romantic walk along the Seine at sunset, crossing historic bridges and admiring riverside architecture.',
  true, 60, 'en' FROM profiles WHERE email = 'test.user@wandrtest.com'
UNION ALL
SELECT id, 'Ancient Rome in 3 Hours',
  'Colosseum, Roman Forum, and Palatine Hill. Walk through 2000 years of history in one incredible morning.',
  true, 180, 'en' FROM profiles WHERE email = 'test.user@wandrtest.com'
UNION ALL
SELECT id, 'Vatican City Complete Tour',
  'Vatican Museums, Sistine Chapel, and St. Peter''s Basilica. A spiritual and artistic journey.',
  true, 210, 'en' FROM profiles WHERE email = 'test.user@wandrtest.com'
UNION ALL
SELECT id, 'Trastevere Food Experience',
  'Discover Rome''s most authentic neighborhood. Traditional trattorias, artisan gelato, and local markets.',
  true, 120, 'en' FROM profiles WHERE email = 'test.user@wandrtest.com'
UNION ALL
SELECT id, 'Baroque Rome: Fountains & Piazzas',
  'Trevi Fountain, Spanish Steps, Piazza Navona. The most beautiful squares and fountains of the eternal city.',
  true, 90, 'en' FROM profiles WHERE email = 'test.user@wandrtest.com'
UNION ALL
SELECT id, 'Hidden Rome Off the Beaten Path',
  'Secret gardens, underground churches, and local neighborhoods tourists never see. Real Roman life.',
  true, 150, 'en' FROM profiles WHERE email = 'test.user@wandrtest.com'
UNION ALL
SELECT id, 'Royal London Walking Tour',
  'Tower of London, Buckingham Palace, and Westminster Abbey. Discover British royal history and pageantry.',
  true, 180, 'en' FROM profiles WHERE email = 'test.user@wandrtest.com'
UNION ALL
SELECT id, 'British Museum Highlights',
  'Expert-guided tour through the British Museum''s greatest treasures from ancient civilizations.',
  true, 120, 'en' FROM profiles WHERE email = 'test.user@wandrtest.com'
UNION ALL
SELECT id, 'Manhattan Highlights in a Day',
  'Central Park, Times Square, Brooklyn Bridge. Experience the energy of New York City.',
  true, 240, 'en' FROM profiles WHERE email = 'test.user@wandrtest.com'
UNION ALL
SELECT id, 'Brooklyn Food & Culture Tour',
  'Explore Brooklyn''s diverse neighborhoods, street art, and amazing food scene from DUMBO to Williamsburg.',
  true, 180, 'en' FROM profiles WHERE email = 'test.user@wandrtest.com';

-- ============================================================================
-- STEP 5.5: ENSURE ALL GUIDES ARE PUBLIC
-- ============================================================================

-- Make sure all test guides are public (they should already be, but this ensures it)
UPDATE guides 
SET is_public = true 
WHERE user_id IN (SELECT id FROM profiles WHERE email = 'test.user@wandrtest.com');

-- ============================================================================
-- STEP 6: ADD GUIDE CATEGORIES (Link guides to categories)
-- ============================================================================

-- Link guides to appropriate categories
-- Barcelona guides
INSERT INTO guide_categories (guide_id, category_id)
SELECT g.id, c.id
FROM guides g, categories c
WHERE g.title = 'Gaudí''s Architectural Masterpieces' AND c.name = 'Architecture';

INSERT INTO guide_categories (guide_id, category_id)
SELECT g.id, c.id
FROM guides g, categories c
WHERE g.title = 'Gaudí''s Architectural Masterpieces' AND c.name = 'Historical';

INSERT INTO guide_categories (guide_id, category_id)
SELECT g.id, c.id
FROM guides g, categories c
WHERE g.title = 'Gothic Quarter Historical Walk' AND c.name = 'Historical';

INSERT INTO guide_categories (guide_id, category_id)
SELECT g.id, c.id
FROM guides g, categories c
WHERE g.title = 'Barcelona Beach & Seafood Tour' AND c.name = 'Food & Drink';

INSERT INTO guide_categories (guide_id, category_id)
SELECT g.id, c.id
FROM guides g, categories c
WHERE g.title = 'Barcelona Beach & Seafood Tour' AND c.name = 'Nature & Parks';

INSERT INTO guide_categories (guide_id, category_id)
SELECT g.id, c.id
FROM guides g, categories c
WHERE g.title = 'Tapas Crawl in El Born' AND c.name = 'Food & Drink';

INSERT INTO guide_categories (guide_id, category_id)
SELECT g.id, c.id
FROM guides g, categories c
WHERE g.title = 'Montjuïc Sunset Views' AND c.name = 'Nature & Parks';

INSERT INTO guide_categories (guide_id, category_id)
SELECT g.id, c.id
FROM guides g, categories c
WHERE g.title = 'Shopping on Passeig de Gràcia' AND c.name = 'Shopping';

INSERT INTO guide_categories (guide_id, category_id)
SELECT g.id, c.id
FROM guides g, categories c
WHERE g.title = 'Shopping on Passeig de Gràcia' AND c.name = 'Architecture';

-- Paris guides
INSERT INTO guide_categories (guide_id, category_id)
SELECT g.id, c.id
FROM guides g, categories c
WHERE g.title = 'Classic Paris in a Day' AND c.name IN ('Historical', 'Art & Culture');

INSERT INTO guide_categories (guide_id, category_id)
SELECT g.id, c.id
FROM guides g, categories c
WHERE g.title = 'Montmartre Artist Trail' AND c.name = 'Art & Culture';

INSERT INTO guide_categories (guide_id, category_id)
SELECT g.id, c.id
FROM guides g, categories c
WHERE g.title = 'Latin Quarter & Saint-Germain' AND c.name = 'Historical';

INSERT INTO guide_categories (guide_id, category_id)
SELECT g.id, c.id
FROM guides g, categories c
WHERE g.title = 'Parisian Bakery Tour' AND c.name = 'Food & Drink';

INSERT INTO guide_categories (guide_id, category_id)
SELECT g.id, c.id
FROM guides g, categories c
WHERE g.title = 'Seine River Evening Stroll' AND c.name = 'Nature & Parks';

-- Rome guides
INSERT INTO guide_categories (guide_id, category_id)
SELECT g.id, c.id
FROM guides g, categories c
WHERE g.title = 'Ancient Rome in 3 Hours' AND c.name = 'Historical';

INSERT INTO guide_categories (guide_id, category_id)
SELECT g.id, c.id
FROM guides g, categories c
WHERE g.title = 'Vatican City Complete Tour' AND c.name IN ('Historical', 'Art & Culture');

INSERT INTO guide_categories (guide_id, category_id)
SELECT g.id, c.id
FROM guides g, categories c
WHERE g.title = 'Trastevere Food Experience' AND c.name = 'Food & Drink';

INSERT INTO guide_categories (guide_id, category_id)
SELECT g.id, c.id
FROM guides g, categories c
WHERE g.title = 'Baroque Rome: Fountains & Piazzas' AND c.name IN ('Historical', 'Architecture');

INSERT INTO guide_categories (guide_id, category_id)
SELECT g.id, c.id
FROM guides g, categories c
WHERE g.title = 'Hidden Rome Off the Beaten Path' AND c.name = 'Historical';

-- London guides
INSERT INTO guide_categories (guide_id, category_id)
SELECT g.id, c.id
FROM guides g, categories c
WHERE g.title = 'Royal London Walking Tour' AND c.name = 'Historical';

INSERT INTO guide_categories (guide_id, category_id)
SELECT g.id, c.id
FROM guides g, categories c
WHERE g.title = 'British Museum Highlights' AND c.name = 'Art & Culture';

-- New York guides
INSERT INTO guide_categories (guide_id, category_id)
SELECT g.id, c.id
FROM guides g, categories c
WHERE g.title = 'Manhattan Highlights in a Day' AND c.name IN ('Historical', 'Nature & Parks');

INSERT INTO guide_categories (guide_id, category_id)
SELECT g.id, c.id
FROM guides g, categories c
WHERE g.title = 'Brooklyn Food & Culture Tour' AND c.name IN ('Food & Drink', 'Art & Culture');

-- ============================================================================
-- STEP 7: CREATE GUIDE WAYPOINTS (CRITICAL FOR LOCATION SEARCH!)
-- ============================================================================

-- Barcelona guides waypoints
INSERT INTO guide_waypoints (guide_id, position, poi_id)
SELECT g.id, 1, p.id
FROM guides g, pois p
WHERE g.title = 'Gaudí''s Architectural Masterpieces' AND p.name = 'Sagrada Familia';

INSERT INTO guide_waypoints (guide_id, position, poi_id)
SELECT g.id, 2, p.id
FROM guides g, pois p
WHERE g.title = 'Gaudí''s Architectural Masterpieces' AND p.name = 'Park Güell';

INSERT INTO guide_waypoints (guide_id, position, poi_id)
SELECT g.id, 1, p.id
FROM guides g, pois p
WHERE g.title = 'Gothic Quarter Historical Walk' AND p.name = 'Gothic Quarter';

INSERT INTO guide_waypoints (guide_id, position, poi_id)
SELECT g.id, 1, p.id
FROM guides g, pois p
WHERE g.title = 'Barcelona Beach & Seafood Tour' AND p.name = 'La Rambla';

INSERT INTO guide_waypoints (guide_id, position, poi_id)
SELECT g.id, 1, p.id
FROM guides g, pois p
WHERE g.title = 'Tapas Crawl in El Born' AND p.name = 'Gothic Quarter';

INSERT INTO guide_waypoints (guide_id, position, poi_id)
SELECT g.id, 1, p.id
FROM guides g, pois p
WHERE g.title = 'Montjuïc Sunset Views' AND p.name = 'Park Güell';

INSERT INTO guide_waypoints (guide_id, position, poi_id)
SELECT g.id, 1, p.id
FROM guides g, pois p
WHERE g.title = 'Shopping on Passeig de Gràcia' AND p.name = 'Sagrada Familia';

-- Paris guides waypoints
INSERT INTO guide_waypoints (guide_id, position, poi_id)
SELECT g.id, 1, p.id
FROM guides g, pois p
WHERE g.title = 'Classic Paris in a Day' AND p.name = 'Eiffel Tower';

INSERT INTO guide_waypoints (guide_id, position, poi_id)
SELECT g.id, 2, p.id
FROM guides g, pois p
WHERE g.title = 'Classic Paris in a Day' AND p.name = 'Louvre Museum';

INSERT INTO guide_waypoints (guide_id, position, poi_id)
SELECT g.id, 1, p.id
FROM guides g, pois p
WHERE g.title = 'Montmartre Artist Trail' AND p.name = 'Montmartre';

INSERT INTO guide_waypoints (guide_id, position, poi_id)
SELECT g.id, 1, p.id
FROM guides g, pois p
WHERE g.title = 'Latin Quarter & Saint-Germain' AND p.name = 'Notre-Dame Cathedral';

INSERT INTO guide_waypoints (guide_id, position, poi_id)
SELECT g.id, 1, p.id
FROM guides g, pois p
WHERE g.title = 'Parisian Bakery Tour' AND p.name = 'Louvre Museum';

INSERT INTO guide_waypoints (guide_id, position, poi_id)
SELECT g.id, 1, p.id
FROM guides g, pois p
WHERE g.title = 'Seine River Evening Stroll' AND p.name = 'Eiffel Tower';

-- Rome guides waypoints
INSERT INTO guide_waypoints (guide_id, position, poi_id)
SELECT g.id, 1, p.id
FROM guides g, pois p
WHERE g.title = 'Ancient Rome in 3 Hours' AND p.name = 'Colosseum';

INSERT INTO guide_waypoints (guide_id, position, poi_id)
SELECT g.id, 1, p.id
FROM guides g, pois p
WHERE g.title = 'Vatican City Complete Tour' AND p.name = 'Vatican Museums';

INSERT INTO guide_waypoints (guide_id, position, poi_id)
SELECT g.id, 1, p.id
FROM guides g, pois p
WHERE g.title = 'Trastevere Food Experience' AND p.name = 'Pantheon';

INSERT INTO guide_waypoints (guide_id, position, poi_id)
SELECT g.id, 1, p.id
FROM guides g, pois p
WHERE g.title = 'Baroque Rome: Fountains & Piazzas' AND p.name = 'Trevi Fountain';

INSERT INTO guide_waypoints (guide_id, position, poi_id)
SELECT g.id, 1, p.id
FROM guides g, pois p
WHERE g.title = 'Hidden Rome Off the Beaten Path' AND p.name = 'Colosseum';

-- London guides waypoints
INSERT INTO guide_waypoints (guide_id, position, poi_id)
SELECT g.id, 1, p.id
FROM guides g, pois p
WHERE g.title = 'Royal London Walking Tour' AND p.name = 'Tower of London';

INSERT INTO guide_waypoints (guide_id, position, poi_id)
SELECT g.id, 2, p.id
FROM guides g, pois p
WHERE g.title = 'Royal London Walking Tour' AND p.name = 'Big Ben';

INSERT INTO guide_waypoints (guide_id, position, poi_id)
SELECT g.id, 1, p.id
FROM guides g, pois p
WHERE g.title = 'British Museum Highlights' AND p.name = 'British Museum';

-- New York guides waypoints
INSERT INTO guide_waypoints (guide_id, position, poi_id)
SELECT g.id, 1, p.id
FROM guides g, pois p
WHERE g.title = 'Manhattan Highlights in a Day' AND p.name = 'Central Park';

INSERT INTO guide_waypoints (guide_id, position, poi_id)
SELECT g.id, 2, p.id
FROM guides g, pois p
WHERE g.title = 'Manhattan Highlights in a Day' AND p.name = 'Brooklyn Bridge';

INSERT INTO guide_waypoints (guide_id, position, poi_id)
SELECT g.id, 1, p.id
FROM guides g, pois p
WHERE g.title = 'Brooklyn Food & Culture Tour' AND p.name = 'Brooklyn Bridge';

-- ============================================================================
-- STEP 8: ADD GUIDE PHOTOS (Using placeholder image service)
-- ============================================================================

-- Note: These use picsum.photos for placeholder images
-- In production, you'd upload real images to your storage bucket

-- Barcelona guides
INSERT INTO guide_photos (guide_id, bucket, object_key, alt_text, is_cover, sort_order, created_by)
SELECT 
  g.id,
  'guide-photos',
  'test/' || g.id || '/cover.jpg',
  'Sagrada Familia exterior',
  true,
  1,
  g.user_id
FROM guides g WHERE g.title = 'Gaudí''s Architectural Masterpieces';

INSERT INTO guide_photos (guide_id, bucket, object_key, alt_text, is_cover, sort_order, created_by)
SELECT 
  g.id,
  'guide-photos',
  'test/' || g.id || '/cover.jpg',
  'Gothic Quarter street',
  true,
  1,
  g.user_id
FROM guides g WHERE g.title = 'Gothic Quarter Historical Walk';

INSERT INTO guide_photos (guide_id, bucket, object_key, alt_text, is_cover, sort_order, created_by)
SELECT 
  g.id,
  'guide-photos',
  'test/' || g.id || '/cover.jpg',
  'Barcelona beach',
  true,
  1,
  g.user_id
FROM guides g WHERE g.title = 'Barcelona Beach & Seafood Tour';

INSERT INTO guide_photos (guide_id, bucket, object_key, alt_text, is_cover, sort_order, created_by)
SELECT 
  g.id,
  'guide-photos',
  'test/' || g.id || '/cover.jpg',
  'Tapas selection',
  true,
  1,
  g.user_id
FROM guides g WHERE g.title = 'Tapas Crawl in El Born';

INSERT INTO guide_photos (guide_id, bucket, object_key, alt_text, is_cover, sort_order, created_by)
SELECT 
  g.id,
  'guide-photos',
  'test/' || g.id || '/cover.jpg',
  'Montjuïc sunset view',
  true,
  1,
  g.user_id
FROM guides g WHERE g.title = 'Montjuïc Sunset Views';

INSERT INTO guide_photos (guide_id, bucket, object_key, alt_text, is_cover, sort_order, created_by)
SELECT 
  g.id,
  'guide-photos',
  'test/' || g.id || '/cover.jpg',
  'Passeig de Gràcia shopping',
  true,
  1,
  g.user_id
FROM guides g WHERE g.title = 'Shopping on Passeig de Gràcia';

-- Paris guides
INSERT INTO guide_photos (guide_id, bucket, object_key, alt_text, is_cover, sort_order, created_by)
SELECT 
  g.id,
  'guide-photos',
  'test/' || g.id || '/cover.jpg',
  'Eiffel Tower view',
  true,
  1,
  g.user_id
FROM guides g WHERE g.title = 'Classic Paris in a Day';

INSERT INTO guide_photos (guide_id, bucket, object_key, alt_text, is_cover, sort_order, created_by)
SELECT 
  g.id,
  'guide-photos',
  'test/' || g.id || '/cover.jpg',
  'Montmartre streets',
  true,
  1,
  g.user_id
FROM guides g WHERE g.title = 'Montmartre Artist Trail';

INSERT INTO guide_photos (guide_id, bucket, object_key, alt_text, is_cover, sort_order, created_by)
SELECT 
  g.id,
  'guide-photos',
  'test/' || g.id || '/cover.jpg',
  'Latin Quarter bookshop',
  true,
  1,
  g.user_id
FROM guides g WHERE g.title = 'Latin Quarter & Saint-Germain';

INSERT INTO guide_photos (guide_id, bucket, object_key, alt_text, is_cover, sort_order, created_by)
SELECT 
  g.id,
  'guide-photos',
  'test/' || g.id || '/cover.jpg',
  'French pastries',
  true,
  1,
  g.user_id
FROM guides g WHERE g.title = 'Parisian Bakery Tour';

INSERT INTO guide_photos (guide_id, bucket, object_key, alt_text, is_cover, sort_order, created_by)
SELECT 
  g.id,
  'guide-photos',
  'test/' || g.id || '/cover.jpg',
  'Seine River at sunset',
  true,
  1,
  g.user_id
FROM guides g WHERE g.title = 'Seine River Evening Stroll';

-- Rome guides
INSERT INTO guide_photos (guide_id, bucket, object_key, alt_text, is_cover, sort_order, created_by)
SELECT 
  g.id,
  'guide-photos',
  'test/' || g.id || '/cover.jpg',
  'Colosseum exterior',
  true,
  1,
  g.user_id
FROM guides g WHERE g.title = 'Ancient Rome in 3 Hours';

INSERT INTO guide_photos (guide_id, bucket, object_key, alt_text, is_cover, sort_order, created_by)
SELECT 
  g.id,
  'guide-photos',
  'test/' || g.id || '/cover.jpg',
  'St. Peter''s Basilica',
  true,
  1,
  g.user_id
FROM guides g WHERE g.title = 'Vatican City Complete Tour';

INSERT INTO guide_photos (guide_id, bucket, object_key, alt_text, is_cover, sort_order, created_by)
SELECT 
  g.id,
  'guide-photos',
  'test/' || g.id || '/cover.jpg',
  'Trastevere street',
  true,
  1,
  g.user_id
FROM guides g WHERE g.title = 'Trastevere Food Experience';

INSERT INTO guide_photos (guide_id, bucket, object_key, alt_text, is_cover, sort_order, created_by)
SELECT 
  g.id,
  'guide-photos',
  'test/' || g.id || '/cover.jpg',
  'Trevi Fountain',
  true,
  1,
  g.user_id
FROM guides g WHERE g.title = 'Baroque Rome: Fountains & Piazzas';

INSERT INTO guide_photos (guide_id, bucket, object_key, alt_text, is_cover, sort_order, created_by)
SELECT 
  g.id,
  'guide-photos',
  'test/' || g.id || '/cover.jpg',
  'Hidden Roman garden',
  true,
  1,
  g.user_id
FROM guides g WHERE g.title = 'Hidden Rome Off the Beaten Path';

-- London guides
INSERT INTO guide_photos (guide_id, bucket, object_key, alt_text, is_cover, sort_order, created_by)
SELECT 
  g.id,
  'guide-photos',
  'test/' || g.id || '/cover.jpg',
  'Tower of London',
  true,
  1,
  g.user_id
FROM guides g WHERE g.title = 'Royal London Walking Tour';

INSERT INTO guide_photos (guide_id, bucket, object_key, alt_text, is_cover, sort_order, created_by)
SELECT 
  g.id,
  'guide-photos',
  'test/' || g.id || '/cover.jpg',
  'British Museum gallery',
  true,
  1,
  g.user_id
FROM guides g WHERE g.title = 'British Museum Highlights';

-- New York guides
INSERT INTO guide_photos (guide_id, bucket, object_key, alt_text, is_cover, sort_order, created_by)
SELECT 
  g.id,
  'guide-photos',
  'test/' || g.id || '/cover.jpg',
  'Central Park aerial',
  true,
  1,
  g.user_id
FROM guides g WHERE g.title = 'Manhattan Highlights in a Day';

INSERT INTO guide_photos (guide_id, bucket, object_key, alt_text, is_cover, sort_order, created_by)
SELECT 
  g.id,
  'guide-photos',
  'test/' || g.id || '/cover.jpg',
  'Brooklyn street art',
  true,
  1,
  g.user_id
FROM guides g WHERE g.title = 'Brooklyn Food & Culture Tour';

-- ============================================================================
-- STEP 9: ADD SOME RATINGS FOR REALISM
-- ============================================================================

-- Add ratings from the test user to various guides for testing
-- Note: Since we only have one test user, all ratings will be from that user
-- This is fine for testing the explore page functionality

INSERT INTO guide_ratings (guide_id, rater_id, rating, comment)
SELECT 
  g.id,
  (SELECT id FROM profiles WHERE email = 'test.user@wandrtest.com'),
  5.0,
  'Absolutely amazing tour! The guide is so knowledgeable about Gaudí''s work. Highly recommended!'
FROM guides g WHERE g.title = 'Gaudí''s Architectural Masterpieces';

INSERT INTO guide_ratings (guide_id, rater_id, rating, comment)
SELECT 
  g.id,
  (SELECT id FROM profiles WHERE email = 'test.user@wandrtest.com'),
  5.0,
  'Perfect introduction to Paris! An excellent guide with fascinating stories.'
FROM guides g WHERE g.title = 'Classic Paris in a Day';

INSERT INTO guide_ratings (guide_id, rater_id, rating, comment)
SELECT 
  g.id,
  (SELECT id FROM profiles WHERE email = 'test.user@wandrtest.com'),
  4.8,
  'The food was incredible! Every stop was delicious. A bit rushed though.'
FROM guides g WHERE g.title = 'Parisian Bakery Tour';

INSERT INTO guide_ratings (guide_id, rater_id, rating, comment)
SELECT 
  g.id,
  (SELECT id FROM profiles WHERE email = 'test.user@wandrtest.com'),
  5.0,
  'Ancient Rome brought to life! Standing in the Colosseum was breathtaking.'
FROM guides g WHERE g.title = 'Ancient Rome in 3 Hours';

INSERT INTO guide_ratings (guide_id, rater_id, rating, comment)
SELECT 
  g.id,
  (SELECT id FROM profiles WHERE email = 'test.user@wandrtest.com'),
  4.7,
  'The Vatican is overwhelming but this tour made it manageable. Great experience!'
FROM guides g WHERE g.title = 'Vatican City Complete Tour';

INSERT INTO guide_ratings (guide_id, rater_id, rating, comment)
SELECT 
  g.id,
  (SELECT id FROM profiles WHERE email = 'test.user@wandrtest.com'),
  4.5,
  'Authentic Roman food and charming neighborhood. Loved the gelato stop!'
FROM guides g WHERE g.title = 'Trastevere Food Experience';

INSERT INTO guide_ratings (guide_id, rater_id, rating, comment)
SELECT 
  g.id,
  (SELECT id FROM profiles WHERE email = 'test.user@wandrtest.com'),
  4.0,
  'Good tour but very crowded at the fountains. Best to go early morning.'
FROM guides g WHERE g.title = 'Baroque Rome: Fountains & Piazzas';

INSERT INTO guide_ratings (guide_id, rater_id, rating, comment)
SELECT 
  g.id,
  (SELECT id FROM profiles WHERE email = 'test.user@wandrtest.com'),
  3.5,
  'Interesting historical facts but the Gothic Quarter can be done on your own.'
FROM guides g WHERE g.title = 'Gothic Quarter Historical Walk';

INSERT INTO guide_ratings (guide_id, rater_id, rating, comment)
SELECT 
  g.id,
  (SELECT id FROM profiles WHERE email = 'test.user@wandrtest.com'),
  4.2,
  'Great tapas selection! The wine pairings were excellent.'
FROM guides g WHERE g.title = 'Tapas Crawl in El Born';

-- ============================================================================
-- VERIFICATION QUERIES
-- ============================================================================

-- Run these to verify your data was created correctly

SELECT 'Test Users Created:' as info, COUNT(*) as count FROM profiles WHERE email LIKE '%@wandrtest.com';

SELECT 'POIs Created:' as info, COUNT(*) as count FROM pois WHERE created_by IN (SELECT id FROM profiles WHERE email LIKE '%@wandrtest.com');

SELECT 'Guides Created:' as info, COUNT(*) as count FROM guides WHERE user_id IN (SELECT id FROM profiles WHERE email LIKE '%@wandrtest.com');

SELECT 'Guide Waypoints Created:' as info, COUNT(*) as count FROM guide_waypoints WHERE guide_id IN (SELECT id FROM guides WHERE user_id IN (SELECT id FROM profiles WHERE email LIKE '%@wandrtest.com'));

SELECT 'Guide Photos Created:' as info, COUNT(*) as count FROM guide_photos WHERE guide_id IN (SELECT id FROM guides WHERE user_id IN (SELECT id FROM profiles WHERE email LIKE '%@wandrtest.com'));

SELECT 'Guide Categories Created:' as info, COUNT(*) as count FROM guide_categories WHERE guide_id IN (SELECT id FROM guides WHERE user_id IN (SELECT id FROM profiles WHERE email LIKE '%@wandrtest.com'));

SELECT 'Guide Ratings Created:' as info, COUNT(*) as count FROM guide_ratings WHERE guide_id IN (SELECT id FROM guides WHERE user_id IN (SELECT id FROM profiles WHERE email LIKE '%@wandrtest.com'));

-- Show guide distribution by city
SELECT 
  CASE 
    WHEN title LIKE '%Barcelona%' OR title LIKE '%Gaudí%' OR title LIKE '%Gothic%' OR title LIKE '%Tapas%' OR title LIKE '%Montjuïc%' THEN 'Barcelona'
    WHEN title LIKE '%Paris%' OR title LIKE '%Montmartre%' OR title LIKE '%Latin Quarter%' OR title LIKE '%Seine%' THEN 'Paris'
    WHEN title LIKE '%Rome%' OR title LIKE '%Vatican%' OR title LIKE '%Trastevere%' OR title LIKE '%Baroque%' OR title LIKE '%Colosseum%' THEN 'Rome'
    WHEN title LIKE '%London%' OR title LIKE '%Royal%' OR title LIKE '%British%' THEN 'London'
    WHEN title LIKE '%Manhattan%' OR title LIKE '%Brooklyn%' THEN 'New York'
    ELSE 'Other'
  END as city,
  COUNT(*) as guide_count
FROM guides
WHERE user_id IN (SELECT id FROM profiles WHERE email LIKE '%@wandrtest.com')
GROUP BY city
ORDER BY guide_count DESC;

-- ============================================================================
-- DONE! 🎉
-- ============================================================================
-- You now have:
-- - 5 test users with profiles
-- - 18 POIs across 5 cities with REAL GPS coordinates
-- - 20 guides with realistic descriptions
-- - Guide waypoints (critical for location search!)
-- - Guide photos (placeholder paths)
-- - Guide categories
-- - 10 ratings for various guides
--
-- Test your Explore page with:
-- - Search "Barcelona" with 25km radius → Should find 6 guides
-- - Search "Paris" with 50km radius → Should find 5 guides
-- - Search "Rome" with 10km radius → Should find 5 guides
-- - Filter by categories (Historical, Food & Drink, etc.)
-- - Sort by rating, popularity, date
-- ============================================================================


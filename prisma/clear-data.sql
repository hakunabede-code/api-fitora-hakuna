-- Empty all app tables in public (schema + _prisma_migrations stay).
-- Does NOT touch Supabase auth.users — delete users in Dashboard → Authentication if you want logins gone.
-- Does NOT run seed. Use: pnpm run db:clear

TRUNCATE TABLE "likes", comments, posts, activities, messages, chatbot_messages, weekly_stats, user_goals, documents, profiles, users CASCADE;

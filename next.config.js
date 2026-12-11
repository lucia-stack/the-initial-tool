/** @type {import('next').NextConfig} */
module.exports = {
  experimental: { serverComponentsExternalPackages: ['@electric-sql/pglite', 'postgres'] },
};

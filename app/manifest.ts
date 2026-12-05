import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Shubhangi Collection — Stock In',
    short_name: 'SC Stock In',
    description: 'Upload vendor photos, format WhatsApp Status cards, and print A4 barcodes.',
    start_url: '/admin/stock-in',
    scope: '/admin',
    display: 'standalone',
    background_color: '#FBF8F3',
    theme_color: '#2A2421',
    icons: [
      {
        src: '/icon-stockin.svg',
        sizes: 'any',
        type: 'image/svg+xml',
        purpose: 'any',
      },
    ],
    share_target: {
      action: '/admin/stock-in?share-target=1',
      method: 'POST',
      enctype: 'multipart/form-data',
      params: {
        title: 'title',
        text: 'text',
        files: [
          {
            name: 'media',
            accept: ['image/*', 'video/*'],
          },
        ],
      },
    },
  };
}

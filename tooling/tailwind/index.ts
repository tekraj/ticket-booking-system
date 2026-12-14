import type { Config } from 'tailwindcss';

export default {
  darkMode: ['class'],
  content: [
    `../../apps/admin-portal/src/**/*.{ts,tsx,stories.tsx}`,
    `../../apps/nsight-web/src/**/*.{ts,tsx,stories.tsx}`,
    `../../apps/docs/stories/**/*.{ts,tsx,stories.tsx}`,
    '../../packages/*/src/**/*.{ts,tsx,stories.tsx}',
  ],
  theme: {
    extend: {
      screens: {
        mobile: '320px',
      },
      colors: {
        base: {
          white: 'var(--base-white)',
          black: 'var(--base-black)',
        },

        agora: {
          DEFAULT: 'var(--agora-background)',
          label: 'var(--agora-label)',
          button: 'var(--agora-button)',
        },

        primary: {
          DEFAULT: 'var(--primary-500)',
          50: 'var(--primary-50)',
          100: 'var(--primary-100)',
          200: 'var(--primary-200)',
          300: 'var(--primary-300)',
          400: 'var(--primary-400)',
          500: 'var(--primary-500)',
          600: 'var(--primary-600)',
          700: 'var(--primary-700)',
          800: 'var(--primary-800)',
          900: 'var(--primary-900)',
        },

        secondary: {
          DEFAULT: 'var(--secondary-500)',
          50: 'var(--secondary-50)',
          100: 'var(--secondary-100)',
          200: 'var(--secondary-200)',
          300: 'var(--secondary-300)',
          400: 'var(--secondary-400)',
          500: 'var(--secondary-500)',
          600: 'var(--secondary-600)',
          700: 'var(--secondary-700)',
          800: 'var(--secondary-800)',
          900: 'var(--secondary-900)',
        },

        gray: {
          DEFAULT: 'var(--gray-500)',
          50: 'var(--gray-50)',
          100: 'var(--gray-100)',
          200: 'var(--gray-200)',
          300: 'var(--gray-300)',
          400: 'var(--gray-400)',
          500: 'var(--gray-500)',
          600: 'var(--gray-600)',
          700: 'var(--gray-700)',
          800: 'var(--gray-800)',
          900: 'rgb(17 17 17 / <alpha-value>)',
        },

        green: {
          DEFAULT: 'var(--green-500)',
          50: 'var(--green-50)',
          100: 'var(--green-100)',
          200: 'var(--green-200)',
          300: 'var(--green-300)',
          400: 'var(--green-400)',
          500: 'var(--green-500)',
          600: 'var(--green-600)',
          700: 'var(--green-700)',
          800: 'var(--green-800)',
          900: 'var(--green-900)',
        },

        yellow: {
          DEFAULT: 'var(--yellow-500)',
          50: 'var(--yellow-50)',
          100: 'var(--yellow-100)',
          200: 'var(--yellow-200)',
          300: 'var(--yellow-300)',
          400: 'var(--yellow-400)',
          500: 'var(--yellow-500)',
          600: 'var(--yellow-600)',
          700: 'var(--yellow-700)',
          800: 'var(--yellow-800)',
          900: 'var(--yellow-900)',
        },

        red: {
          DEFAULT: 'var(--red-500)',
          50: 'var(--red-50)',
          100: 'var(--red-100)',
          200: 'var(--red-200)',
          300: 'var(--red-300)',
          400: 'var(--red-400)',
          500: 'var(--red-500)',
          600: 'var(--red-600)',
          700: 'var(--red-700)',
          800: 'var(--red-800)',
          900: 'var(--red-900)',
        },

        additional: {
          turquoise: 'var(--additional-turquoise)',
          greenSea: 'var(--additional-greenSea)',
          emerald: 'var(--additional-emerald)',
          nephritis: 'var(--additional-nephritis)',
          peterRiver: 'var(--additional-peterRiver)',
          belizeHole: 'var(--additional-belizeHole)',
          amethyst: 'var(--additional-amethyst)',
          wisteria: 'var(--additional-wisteria)',
          wetAsphalt: 'var(--additional-wetAsphalt)',
          midnightBlue: 'var(--additional-midnightBlue)',
          sunFlower: 'var(--additional-sunFlower)',
          orange: 'var(--additional-orange)',
          carrot: 'var(--additional-carrot)',
          pumpkin: 'var(--additional-pumpkin)',
          alizarin: 'var(--additional-alizarin)',
          pomegranate: 'var(--additional-pomegranate)',
        },

        branding: {
          50: 'var(--branding-50)',
          100: 'var(--branding-100)',
          150: 'var(--branding-150)',
          200: 'var(--branding-200)',
          250: 'var(--branding-250)',
          300: 'var(--branding-300)',
          350: 'var(--branding-350)',
          400: 'var(--branding-400)',
          450: 'var(--branding-450)',
          500: 'var(--branding-500)',
          550: 'var(--branding-550)',
          600: 'var(--branding-600)',
          650: 'var(--branding-650)',
          700: 'var(--branding-700)',
          750: 'var(--branding-750)',
          800: 'var(--branding-800)',
          850: 'var(--branding-850)',
          900: 'var(--branding-900)',
          950: 'var(--branding-950)',
          1000: 'var(--branding-1000)',
          muted: 'var(--branding-muted)',
          text: 'var(--branding-text)',
          light: 'var(--branding-light)',
          dark: 'var(--branding-dark)',
          controls: 'var(--branding-controls)',
          button: 'var(--branding-button)',
        },

        gradient: {
          DEFAULT: 'var(--gradient)',
        },

        accent: {
          DEFAULT: 'var(--accent)',
          foreground: 'var(--accent-foreground)',
        },

        // local figma variables starts here

        // text variables
        office: 'var(--primary-500)',
        telehealth: 'var(--secondary-500)',
        onDark: {
          low: 'var(--gray-500)',
          medium: 'var(--gray-400)',
          high: 'var(--base-white)',
        },
        onLight: {
          low: 'var(--gray-400)',
          medium: 'var(--gray-500)',
          high: 'var(--gray-900)',
        },

        icon: {
          office: 'var(--primary-500)',
          telehealth: 'var(--secondary-500)',
          onDark: {
            low: 'var(--gray-500)',
            medium: 'var(--gray-400)',
            high: 'var(--base-white)',
          },
          onLight: {
            low: 'var(--gray-400)',
            medium: 'var(--gray-500)',
            high: 'var(--gray-900)',
          },
        },

        status: {
          success: {
            DEFAULT: 'var(--green-500)',
            hover: 'var(--green-600)',
            background: 'var(--green-50)',
            border: 'var(--green-200)',
          },
          warning: {
            DEFAULT: 'var(--yellow-500)',
            hover: 'var(--yellow-600)',
            background: 'var(--yellow-50)',
            border: 'var(--yellow-200)',
          },
          alert: {
            DEFAULT: 'var(--red-500)',
            hover: 'var(--red-600)',
            background: 'var(--red-50)',
            border: 'var(--red-200)',
          },
        },

        controls: {
          primary: {
            disable: 'var(--gray-400)',
            office: {
              DEFAULT: 'var(--primary-500)',
              hover: 'var(--primary-600)',
            },
            telehealth: {
              DEFAULT: 'var(--secondary-500)',
              hover: 'var(--secondary-600)',
            },
          },
          secondary: {
            disable: 'var(--gray-50)',
            office: {
              DEFAULT: 'var(--primary-50)',
              hover: 'var(--primary-100)',
            },
            telehealth: {
              DEFAULT: 'var(--secondary-50)',
              hover: 'var(--secondary-100)',
            },
          },
          agora: {
            DEFAULT: 'var(--gray-800)',
            button: 'var(--agora-button)',
            border: 'var(--gray-700)',
            label: 'var(--agora-label)',
          },
        },

        inputs: {
          border: {
            DEFAULT: 'var(--gray-300)',
            disable: 'var(--gray-200)',
            office: {
              focus: 'var(--primary-500)',
              active: 'var(--primary-300)',
            },
            telehealth: {
              focus: 'var(--secondary-500)',
              active: 'var(--secondary-300)',
            },
          },
          background: {
            disable: 'var(--gray-100)',
            active: 'var(--primary-100)',
          },
        },

        card: {
          background: 'var(--gray-50)',
          border: 'var(--gray-200)',
          office: {
            background: 'var(--primary-50)',
            border: 'var(--primary-100)',
          },
          telehealth: {
            background: 'var(--secondary-50)',
            border: 'var(--secondary-200)',
          },
        },

        table: {
          border: 'var(--gray-300)',
          background: {
            DEFAULT: 'var(--base-white)',
            zebra: 'var(--gray-50)',
            accordion: 'var(--gray-100)',
            focus: {
              office: 'var(--primary-50)',
              telehealth: 'var(--secondary-50)',
            },
          },
        },

        modal: {
          border: 'var(--gray-300)',
          background: 'var(--base-white)',
        },

        screen: {
          background: 'var(--base-white)',
          border: 'var(--gray-300)',
        },

        // local figma variables ends here
      },

      borderRadius: {
        DEFAULT: 'var(--radius)', // 12px
        xs: 'calc(var(--radius) - 8px)', // 4px
        sm: 'calc(var(--radius) - 4px)', // 8px
        md: `var(--radius)`, // 12px
        lg: `calc(var(--radius) + 4px)`, // 16px
      },

      fontSize: {
        'body-1': '1.25rem',
        'body-2': '1rem',
        'body-3': '1rem',
        'body-4': '0.875rem',
        'body-5': '0.75rem',
      },

      boxShadow: {
        counter: 'inset 0 0 0 9999px rgba(0, 0, 0, 0.2)',
        dialog:
          '0px 10px 10px 0px rgba(0, 0, 0, 0.04), 0px 20px 25px 0px rgba(0, 0, 0, 0.10)',
        chip: '0px 2px 8px 0px rgba(0, 0, 0, 0.08)',
        switch: '0px 2px 4px 0px rgba(0, 0, 0, 0.08)',
        'box-sm':
          '0px 0px 5px 0px rgba(0,0,0,.02),0px 2px 10px 0px rgba(0,0,0,.06),0px 0px 1px 0px rgba(0,0,0,.3)',
        'box-md':
          '0px 0px 15px 0px rgba(0,0,0,.03),0px 2px 30px 0px rgba(0,0,0,.08),0px 0px 1px 0px rgba(0,0,0,.3)',
        'box-lg':
          '0px 0px 30px 0px rgba(0,0,0,.04),0px 30px 60px 0px rgba(0,0,0,.12),0px 0px 1px 0px rgba(0,0,0,.3)',
        control: '0 4px 8px 0 hsla(0, 0%, 0%, 0.08)',
        label: '0 4px 16px 0 hsla(0, 0%, 0%, 0.12);',
      },

      keyframes: {
        'accordion-down': {
          from: { height: '0px' },
          to: { height: 'var(--radix-accordion-content-height)' },
        },
        'accordion-up': {
          from: { height: 'var(--radix-accordion-content-height)' },
          to: { height: '0px' },
        },
      },
      animation: {
        'accordion-down': 'accordion-down 0.2s ease-out',
        'accordion-up': 'accordion-up 0.2s ease-out',
      },
    },
  },
  plugins: [require('tailwindcss-animate')],
} satisfies Config;

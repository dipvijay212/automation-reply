export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type Database = {
  public: {
    Tables: {
      affiliate_earnings: {
        Row: {
          affiliate_network: string;
          amount: number;
          created_at: string;
          currency: string;
          earned_on: string;
          id: string;
          note: string | null;
          reference: string | null;
          source: string;
          status: string;
          updated_at: string;
        };
        Insert: {
          affiliate_network: string;
          amount: number;
          created_at?: string;
          currency?: string;
          earned_on: string;
          id?: string;
          note?: string | null;
          reference?: string | null;
          source?: string;
          status: string;
          updated_at?: string;
        };
        Update: {
          affiliate_network?: string;
          amount?: number;
          created_at?: string;
          currency?: string;
          earned_on?: string;
          id?: string;
          note?: string | null;
          reference?: string | null;
          source?: string;
          status?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      affiliate_links: {
        Row: {
          affiliate_network: string;
          affiliate_url: string;
          allowed_channels: string[];
          channel_approvals: Json;
          commission_rate: number | null;
          created_at: string;
          id: string;
          is_active: boolean;
          last_verified_at: string | null;
          notes: string | null;
          original_url: string;
          product_id: string;
          retailer: string;
          updated_at: string;
          verification_status: string;
        };
        ComputedFields: never;
        Insert: {
          affiliate_network: string;
          affiliate_url: string;
          allowed_channels?: string[];
          channel_approvals?: Json;
          commission_rate?: number | null;
          created_at?: string;
          id?: string;
          is_active?: boolean;
          last_verified_at?: string | null;
          notes?: string | null;
          original_url: string;
          product_id: string;
          retailer: string;
          updated_at?: string;
          verification_status?: string;
        };
        Update: {
          affiliate_network?: string;
          affiliate_url?: string;
          allowed_channels?: string[];
          channel_approvals?: Json;
          commission_rate?: number | null;
          created_at?: string;
          id?: string;
          is_active?: boolean;
          last_verified_at?: string | null;
          notes?: string | null;
          original_url?: string;
          product_id?: string;
          retailer?: string;
          updated_at?: string;
          verification_status?: string;
        };
        Relationships: [
          {
            foreignKeyName: "affiliate_links_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "products";
            referencedColumns: ["id"];
          },
        ];
      };
      audit_logs: {
        Row: {
          action: string;
          actor_id: string | null;
          actor_type: string;
          created_at: string;
          id: number;
          new_data: Json | null;
          old_data: Json | null;
          record_id: string | null;
          table_name: string | null;
        };
        ComputedFields: never;
        Insert: {
          action: string;
          actor_id?: string | null;
          actor_type?: string;
          created_at?: string;
          id?: never;
          new_data?: Json | null;
          old_data?: Json | null;
          record_id?: string | null;
          table_name?: string | null;
        };
        Update: {
          action?: string;
          actor_id?: string | null;
          actor_type?: string;
          created_at?: string;
          id?: never;
          new_data?: Json | null;
          old_data?: Json | null;
          record_id?: string | null;
          table_name?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "audit_logs_actor_id_fkey";
            columns: ["actor_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      automations: {
        Row: {
          affiliate_link_id: string;
          archived_at: string | null;
          created_at: string;
          id: string;
          is_enabled: boolean;
          match_mode: string;
          name: string;
          private_reply_template: string | null;
          product_id: string;
          public_reply_template: string | null;
          reel_id: string | null;
          trigger_keywords: string[];
          trigger_type: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          affiliate_link_id: string;
          archived_at?: string | null;
          created_at?: string;
          id?: string;
          is_enabled?: boolean;
          match_mode?: string;
          name: string;
          private_reply_template?: string | null;
          product_id: string;
          public_reply_template?: string | null;
          reel_id?: string | null;
          trigger_keywords: string[];
          trigger_type?: string;
          updated_at?: string;
        };
        Update: {
          affiliate_link_id?: string;
          archived_at?: string | null;
          created_at?: string;
          id?: string;
          is_enabled?: boolean;
          match_mode?: string;
          name?: string;
          private_reply_template?: string | null;
          product_id?: string;
          public_reply_template?: string | null;
          reel_id?: string | null;
          trigger_keywords?: string[];
          trigger_type?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "automations_affiliate_link_product_fkey";
            columns: ["affiliate_link_id", "product_id"];
            isOneToOne: false;
            referencedRelation: "affiliate_links";
            referencedColumns: ["id", "product_id"];
          },
          {
            foreignKeyName: "automations_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "products";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "automations_reel_id_fkey";
            columns: ["reel_id"];
            isOneToOne: false;
            referencedRelation: "instagram_reels";
            referencedColumns: ["id"];
          },
        ];
      };
      analytics_counts: {
        Row: {
          hour: string;
          metric: string;
          n: number;
          subject_id: string | null;
        };
        Insert: {
          hour: string;
          metric: string;
          n: number;
          subject_id?: string | null;
        };
        Update: {
          hour?: string;
          metric?: string;
          n?: number;
          subject_id?: string | null;
        };
        Relationships: [];
      };
      edge_function_calls: {
        Row: {
          caller: string;
          calls: number;
          day: string;
          failures: number;
          function_name: string;
        };
        ComputedFields: never;
        Insert: {
          caller: string;
          calls?: number;
          day?: string;
          failures?: number;
          function_name: string;
        };
        Update: {
          caller?: string;
          calls?: number;
          day?: string;
          failures?: number;
          function_name?: string;
        };
        Relationships: [];
      };
      instagram_accounts: {
        Row: {
          account_type: string | null;
          connected_at: string;
          created_at: string;
          disconnected_at: string | null;
          display_name: string | null;
          health: string;
          health_error: string | null;
          id: string;
          ig_user_id: string;
          is_active: boolean;
          last_checked_at: string | null;
          last_synced_at: string | null;
          permission_error: string | null;
          permissions: string[];
          profile_picture_url: string | null;
          sending_paused_until: string | null;
          token_expires_at: string | null;
          token_refreshed_at: string | null;
          updated_at: string;
          username: string;
          webhook_fields: string[];
          webhook_subscribed_at: string | null;
        };
        ComputedFields: never;
        Insert: {
          account_type?: string | null;
          connected_at?: string;
          created_at?: string;
          disconnected_at?: string | null;
          display_name?: string | null;
          health?: string;
          health_error?: string | null;
          id?: string;
          ig_user_id: string;
          is_active?: boolean;
          last_checked_at?: string | null;
          last_synced_at?: string | null;
          permission_error?: string | null;
          permissions?: string[];
          profile_picture_url?: string | null;
          sending_paused_until?: string | null;
          token_expires_at?: string | null;
          token_refreshed_at?: string | null;
          updated_at?: string;
          username: string;
          webhook_fields?: string[];
          webhook_subscribed_at?: string | null;
        };
        Update: {
          account_type?: string | null;
          connected_at?: string;
          created_at?: string;
          disconnected_at?: string | null;
          display_name?: string | null;
          health?: string;
          health_error?: string | null;
          id?: string;
          ig_user_id?: string;
          is_active?: boolean;
          last_checked_at?: string | null;
          last_synced_at?: string | null;
          permission_error?: string | null;
          permissions?: string[];
          profile_picture_url?: string | null;
          sending_paused_until?: string | null;
          token_expires_at?: string | null;
          token_refreshed_at?: string | null;
          updated_at?: string;
          username?: string;
          webhook_fields?: string[];
          webhook_subscribed_at?: string | null;
        };
        Relationships: [];
      };
      instagram_media_sync: {
        Row: {
          captions_available: boolean;
          error: string | null;
          fetched_count: number;
          finished_at: string | null;
          instagram_account_id: string;
          last_completed_at: string | null;
          missing_count: number;
          requested_by: string | null;
          retry_at: string | null;
          run_id: string;
          started_at: string;
          status: string;
        };
        ComputedFields: never;
        Insert: {
          captions_available?: boolean;
          error?: string | null;
          fetched_count?: number;
          finished_at?: string | null;
          instagram_account_id: string;
          last_completed_at?: string | null;
          missing_count?: number;
          requested_by?: string | null;
          retry_at?: string | null;
          run_id?: string;
          started_at?: string;
          status?: string;
        };
        Update: {
          captions_available?: boolean;
          error?: string | null;
          fetched_count?: number;
          finished_at?: string | null;
          instagram_account_id?: string;
          last_completed_at?: string | null;
          missing_count?: number;
          requested_by?: string | null;
          retry_at?: string | null;
          run_id?: string;
          started_at?: string;
          status?: string;
        };
        Relationships: [
          {
            foreignKeyName: "instagram_media_sync_instagram_account_id_fkey";
            columns: ["instagram_account_id"];
            isOneToOne: true;
            referencedRelation: "instagram_accounts";
            referencedColumns: ["id"];
          },
        ];
      };
      instagram_reels: {
        Row: {
          caption: string | null;
          created_at: string;
          id: string;
          ig_media_id: string;
          instagram_account_id: string;
          is_comment_enabled: boolean | null;
          last_synced_at: string | null;
          media_product_type: string | null;
          media_type: string;
          media_url: string | null;
          missing_since: string | null;
          permalink: string | null;
          product_id: string | null;
          published_at: string | null;
          thumbnail_url: string | null;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          caption?: string | null;
          created_at?: string;
          id?: string;
          ig_media_id: string;
          instagram_account_id: string;
          is_comment_enabled?: boolean | null;
          last_synced_at?: string | null;
          media_product_type?: string | null;
          media_type: string;
          media_url?: string | null;
          missing_since?: string | null;
          permalink?: string | null;
          product_id?: string | null;
          published_at?: string | null;
          thumbnail_url?: string | null;
          updated_at?: string;
        };
        Update: {
          caption?: string | null;
          created_at?: string;
          id?: string;
          ig_media_id?: string;
          instagram_account_id?: string;
          is_comment_enabled?: boolean | null;
          last_synced_at?: string | null;
          media_product_type?: string | null;
          media_type?: string;
          media_url?: string | null;
          missing_since?: string | null;
          permalink?: string | null;
          product_id?: string | null;
          published_at?: string | null;
          thumbnail_url?: string | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "instagram_reels_instagram_account_id_fkey";
            columns: ["instagram_account_id"];
            isOneToOne: false;
            referencedRelation: "instagram_accounts";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "instagram_reels_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "products";
            referencedColumns: ["id"];
          },
        ];
      };
      instagram_test_replies: {
        Row: {
          comment_id: string;
          created_at: string;
          error_message: string | null;
          id: string;
          instagram_account_id: string;
          message_id: string | null;
          message_text: string;
          recipient_id: string | null;
          requested_by: string | null;
          status: string;
          updated_at: string;
          webhook_event_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          comment_id: string;
          created_at?: string;
          error_message?: string | null;
          id?: string;
          instagram_account_id: string;
          message_id?: string | null;
          message_text: string;
          recipient_id?: string | null;
          requested_by?: string | null;
          status?: string;
          updated_at?: string;
          webhook_event_id?: string | null;
        };
        Update: {
          comment_id?: string;
          created_at?: string;
          error_message?: string | null;
          id?: string;
          instagram_account_id?: string;
          message_id?: string | null;
          message_text?: string;
          recipient_id?: string | null;
          requested_by?: string | null;
          status?: string;
          updated_at?: string;
          webhook_event_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "instagram_test_replies_instagram_account_id_fkey";
            columns: ["instagram_account_id"];
            isOneToOne: false;
            referencedRelation: "instagram_accounts";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "instagram_test_replies_webhook_event_id_fkey";
            columns: ["webhook_event_id"];
            isOneToOne: false;
            referencedRelation: "webhook_events";
            referencedColumns: ["id"];
          },
        ];
      };
      message_logs: {
        Row: {
          automation_id: string | null;
          counterpart_id: string | null;
          counterpart_username: string | null;
          created_at: string;
          details: Json | null;
          direction: string;
          error_code: string | null;
          error_message: string | null;
          id: string;
          ig_object_id: string | null;
          instagram_account_id: string | null;
          message_queue_id: string | null;
          message_text: string | null;
          message_type: string;
          status: string;
        };
        ComputedFields: never;
        Insert: {
          automation_id?: string | null;
          counterpart_id?: string | null;
          counterpart_username?: string | null;
          created_at?: string;
          details?: Json | null;
          direction: string;
          error_code?: string | null;
          error_message?: string | null;
          id?: string;
          ig_object_id?: string | null;
          instagram_account_id?: string | null;
          message_queue_id?: string | null;
          message_text?: string | null;
          message_type: string;
          status: string;
        };
        Update: {
          automation_id?: string | null;
          counterpart_id?: string | null;
          counterpart_username?: string | null;
          created_at?: string;
          details?: Json | null;
          direction?: string;
          error_code?: string | null;
          error_message?: string | null;
          id?: string;
          ig_object_id?: string | null;
          instagram_account_id?: string | null;
          message_queue_id?: string | null;
          message_text?: string | null;
          message_type?: string;
          status?: string;
        };
        Relationships: [
          {
            foreignKeyName: "message_logs_automation_id_fkey";
            columns: ["automation_id"];
            isOneToOne: false;
            referencedRelation: "automations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "message_logs_instagram_account_id_fkey";
            columns: ["instagram_account_id"];
            isOneToOne: false;
            referencedRelation: "instagram_accounts";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "message_logs_message_queue_id_fkey";
            columns: ["message_queue_id"];
            isOneToOne: false;
            referencedRelation: "message_queue";
            referencedColumns: ["id"];
          },
        ];
      };
      message_queue: {
        Row: {
          affiliate_link_id: string | null;
          attempts: number;
          automation_id: string | null;
          comment_id: string;
          completed_at: string | null;
          created_at: string;
          expires_at: string | null;
          id: string;
          idempotency_key: string;
          instagram_account_id: string;
          last_error: string | null;
          lease_expires_at: string | null;
          matched_keyword: string | null;
          max_attempts: number;
          message_type: string;
          meta_message_id: string | null;
          next_attempt_at: string;
          payload: NonNullable<Json>;
          product_id: string | null;
          reason_code: string | null;
          review_outcome: string | null;
          reviewed_at: string | null;
          reviewed_by: string | null;
          send_attempt: number | null;
          send_started_at: string | null;
          status: string;
          updated_at: string;
          webhook_event_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          affiliate_link_id?: string | null;
          attempts?: number;
          automation_id?: string | null;
          comment_id: string;
          completed_at?: string | null;
          created_at?: string;
          expires_at?: string | null;
          id?: string;
          idempotency_key: string;
          instagram_account_id: string;
          last_error?: string | null;
          lease_expires_at?: string | null;
          matched_keyword?: string | null;
          max_attempts?: number;
          message_type: string;
          meta_message_id?: string | null;
          next_attempt_at?: string;
          payload: NonNullable<Json>;
          product_id?: string | null;
          reason_code?: string | null;
          review_outcome?: string | null;
          reviewed_at?: string | null;
          reviewed_by?: string | null;
          send_attempt?: number | null;
          send_started_at?: string | null;
          status?: string;
          updated_at?: string;
          webhook_event_id?: string | null;
        };
        Update: {
          affiliate_link_id?: string | null;
          attempts?: number;
          automation_id?: string | null;
          comment_id?: string;
          completed_at?: string | null;
          created_at?: string;
          expires_at?: string | null;
          id?: string;
          idempotency_key?: string;
          instagram_account_id?: string;
          last_error?: string | null;
          lease_expires_at?: string | null;
          matched_keyword?: string | null;
          max_attempts?: number;
          message_type?: string;
          meta_message_id?: string | null;
          next_attempt_at?: string;
          payload?: NonNullable<Json>;
          product_id?: string | null;
          reason_code?: string | null;
          review_outcome?: string | null;
          reviewed_at?: string | null;
          reviewed_by?: string | null;
          send_attempt?: number | null;
          send_started_at?: string | null;
          status?: string;
          updated_at?: string;
          webhook_event_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "message_queue_affiliate_link_id_fkey";
            columns: ["affiliate_link_id"];
            isOneToOne: false;
            referencedRelation: "affiliate_links";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "message_queue_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "products";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "message_queue_reviewed_by_fkey";
            columns: ["reviewed_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "message_queue_automation_id_fkey";
            columns: ["automation_id"];
            isOneToOne: false;
            referencedRelation: "automations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "message_queue_instagram_account_id_fkey";
            columns: ["instagram_account_id"];
            isOneToOne: false;
            referencedRelation: "instagram_accounts";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "message_queue_webhook_event_id_fkey";
            columns: ["webhook_event_id"];
            isOneToOne: false;
            referencedRelation: "webhook_events";
            referencedColumns: ["id"];
          },
        ];
      };
      product_images: {
        Row: {
          created_at: string;
          height: number | null;
          id: string;
          mime_type: string;
          product_id: string;
          rights_confirmed: boolean;
          size_bytes: number | null;
          status: string;
          storage_path: string;
          updated_at: string;
          uploaded_by: string | null;
          width: number | null;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          height?: number | null;
          id?: string;
          mime_type: string;
          product_id: string;
          rights_confirmed: boolean;
          size_bytes?: number | null;
          status?: string;
          storage_path?: never;
          updated_at?: string;
          uploaded_by?: string | null;
          width?: number | null;
        };
        Update: {
          created_at?: string;
          height?: number | null;
          id?: string;
          mime_type?: string;
          product_id?: string;
          rights_confirmed?: boolean;
          size_bytes?: number | null;
          status?: string;
          storage_path?: never;
          updated_at?: string;
          uploaded_by?: string | null;
          width?: number | null;
        };
        Relationships: [
          {
            foreignKeyName: "product_images_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "products";
            referencedColumns: ["id"];
          },
        ];
      };
      products: {
        Row: {
          archived_at: string | null;
          archived_by: string | null;
          category: string | null;
          created_at: string;
          currency: string;
          description: string | null;
          display_price: number | null;
          id: string;
          image_id: string | null;
          image_url: string | null;
          is_active: boolean;
          is_featured: boolean;
          is_public: boolean;
          is_published: boolean;
          name: string;
          original_price: number | null;
          price_last_verified_at: string | null;
          product_code: string;
          slug: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          archived_at?: string | null;
          archived_by?: string | null;
          category?: string | null;
          created_at?: string;
          currency?: string;
          description?: string | null;
          display_price?: number | null;
          id?: string;
          image_id?: string | null;
          image_url?: string | null;
          is_active?: boolean;
          is_featured?: boolean;
          is_public?: never;
          is_published?: boolean;
          name: string;
          original_price?: number | null;
          price_last_verified_at?: string | null;
          product_code?: string;
          slug: string;
          updated_at?: string;
        };
        Update: {
          archived_at?: string | null;
          archived_by?: string | null;
          category?: string | null;
          created_at?: string;
          currency?: string;
          description?: string | null;
          display_price?: number | null;
          id?: string;
          image_id?: string | null;
          image_url?: string | null;
          is_active?: boolean;
          is_featured?: boolean;
          is_public?: never;
          is_published?: boolean;
          name?: string;
          original_price?: number | null;
          price_last_verified_at?: string | null;
          product_code?: string;
          slug?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "products_image_fkey";
            columns: ["image_id", "id"];
            isOneToOne: false;
            referencedRelation: "product_images";
            referencedColumns: ["id", "product_id"];
          },
        ];
      };
      profiles: {
        Row: {
          avatar_url: string | null;
          created_at: string;
          email: string | null;
          full_name: string | null;
          id: string;
          role: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          avatar_url?: string | null;
          created_at?: string;
          email?: string | null;
          full_name?: string | null;
          id: string;
          role?: string;
          updated_at?: string;
        };
        Update: {
          avatar_url?: string | null;
          created_at?: string;
          email?: string | null;
          full_name?: string | null;
          id?: string;
          role?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      settings: {
        Row: {
          created_at: string;
          description: string | null;
          key: string;
          updated_at: string;
          updated_by: string | null;
          value: NonNullable<Json>;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          description?: string | null;
          key: string;
          updated_at?: string;
          updated_by?: string | null;
          value: NonNullable<Json>;
        };
        Update: {
          created_at?: string;
          description?: string | null;
          key?: string;
          updated_at?: string;
          updated_by?: string | null;
          value?: NonNullable<Json>;
        };
        Relationships: [
          {
            foreignKeyName: "settings_updated_by_fkey";
            columns: ["updated_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      webhook_events: {
        Row: {
          attempts: number;
          dedupe_key: string | null;
          delivery_count: number;
          field: string | null;
          id: string;
          ig_entry_id: string | null;
          instagram_account_id: string | null;
          last_delivered_at: string;
          last_error: string | null;
          matched: boolean;
          locked_at: string | null;
          next_attempt_at: string | null;
          object_type: string | null;
          occurred_at: string | null;
          payload: NonNullable<Json>;
          processed_at: string | null;
          reason_code: string | null;
          received_at: string;
          signature_valid: boolean;
          source: string;
          status: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          attempts?: number;
          dedupe_key?: string | null;
          delivery_count?: number;
          field?: string | null;
          id?: string;
          ig_entry_id?: string | null;
          instagram_account_id?: string | null;
          last_delivered_at?: string;
          last_error?: string | null;
          matched?: boolean;
          locked_at?: string | null;
          next_attempt_at?: string | null;
          object_type?: string | null;
          occurred_at?: string | null;
          payload: NonNullable<Json>;
          processed_at?: string | null;
          reason_code?: string | null;
          received_at?: string;
          signature_valid: boolean;
          source?: string;
          status?: string;
          updated_at?: string;
        };
        Update: {
          attempts?: number;
          dedupe_key?: string | null;
          delivery_count?: number;
          field?: string | null;
          id?: string;
          ig_entry_id?: string | null;
          instagram_account_id?: string | null;
          last_delivered_at?: string;
          last_error?: string | null;
          matched?: boolean;
          locked_at?: string | null;
          next_attempt_at?: string | null;
          object_type?: string | null;
          occurred_at?: string | null;
          payload?: NonNullable<Json>;
          processed_at?: string | null;
          reason_code?: string | null;
          received_at?: string;
          signature_valid?: boolean;
          source?: string;
          status?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "webhook_events_instagram_account_id_fkey";
            columns: ["instagram_account_id"];
            isOneToOne: false;
            referencedRelation: "instagram_accounts";
            referencedColumns: ["id"];
          },
        ];
      };
      reel_publish_logs: {
        Row: {
          created_at: string;
          details: Json | null;
          id: string;
          message: string;
          scheduled_reel_id: string;
          status: string;
          step: string;
        };
        Insert: {
          created_at?: string;
          details?: Json | null;
          id?: string;
          message: string;
          scheduled_reel_id: string;
          status?: string;
          step: string;
        };
        Update: {
          created_at?: string;
          details?: Json | null;
          id?: string;
          message?: string;
          scheduled_reel_id?: string;
          status?: string;
          step?: string;
        };
        Relationships: [
          {
            foreignKeyName: "reel_publish_logs_scheduled_reel_id_fkey";
            columns: ["scheduled_reel_id"];
            isOneToOne: false;
            referencedRelation: "scheduled_reels";
            referencedColumns: ["id"];
          },
        ];
      };
      scheduled_reels: {
        Row: {
          affiliate_link_id: string | null;
          attempts: number;
          auto_enable_automation: boolean;
          automation_activation_error: string | null;
          automation_activation_status: string;
          automation_id: string | null;
          automation_name: string | null;
          caption: string | null;
          cloudinary_bytes: number | null;
          cloudinary_delete_after: string | null;
          cloudinary_delete_attempts: number;
          cloudinary_delete_error: string | null;
          cloudinary_deleted_at: string | null;
          cloudinary_delivery_type: string;
          cloudinary_format: string | null;
          cloudinary_public_id: string | null;
          cloudinary_resource_type: string;
          created_at: string;
          created_by: string | null;
          error_code: string | null;
          hashtags: string[];
          id: string;
          ig_container_id: string | null;
          ig_media_id: string | null;
          instagram_account_id: string;
          last_error: string | null;
          locked_at: string | null;
          match_mode: string;
          max_attempts: number;
          next_attempt_at: string | null;
          permalink: string | null;
          private_reply_template: string | null;
          product_id: string | null;
          public_reply_template: string | null;
          publication_verified_at: string | null;
          publish_started_at: string | null;
          published_at: string | null;
          published_reel_id: string | null;
          scheduled_for: string | null;
          share_to_feed: boolean;
          status: string;
          thumb_offset_ms: number | null;
          title: string | null;
          trigger_keywords: string[];
          updated_at: string;
          video_duration_sec: number | null;
          video_height: number | null;
          video_width: number | null;
        };
        Insert: {
          affiliate_link_id?: string | null;
          attempts?: number;
          auto_enable_automation?: boolean;
          automation_activation_error?: string | null;
          automation_activation_status?: string;
          automation_id?: string | null;
          automation_name?: string | null;
          caption?: string | null;
          cloudinary_bytes?: number | null;
          cloudinary_delete_after?: string | null;
          cloudinary_delete_attempts?: number;
          cloudinary_delete_error?: string | null;
          cloudinary_deleted_at?: string | null;
          cloudinary_delivery_type?: string;
          cloudinary_format?: string | null;
          cloudinary_public_id?: string | null;
          cloudinary_resource_type?: string;
          created_at?: string;
          created_by?: string | null;
          error_code?: string | null;
          hashtags?: string[];
          id?: string;
          ig_container_id?: string | null;
          ig_media_id?: string | null;
          instagram_account_id: string;
          last_error?: string | null;
          locked_at?: string | null;
          match_mode?: string;
          max_attempts?: number;
          next_attempt_at?: string | null;
          permalink?: string | null;
          private_reply_template?: string | null;
          product_id?: string | null;
          public_reply_template?: string | null;
          publication_verified_at?: string | null;
          publish_started_at?: string | null;
          published_at?: string | null;
          published_reel_id?: string | null;
          scheduled_for?: string | null;
          share_to_feed?: boolean;
          status?: string;
          thumb_offset_ms?: number | null;
          title?: string | null;
          trigger_keywords?: string[];
          updated_at?: string;
          video_duration_sec?: number | null;
          video_height?: number | null;
          video_width?: number | null;
        };
        Update: {
          affiliate_link_id?: string | null;
          attempts?: number;
          auto_enable_automation?: boolean;
          automation_activation_error?: string | null;
          automation_activation_status?: string;
          automation_id?: string | null;
          automation_name?: string | null;
          caption?: string | null;
          cloudinary_bytes?: number | null;
          cloudinary_delete_after?: string | null;
          cloudinary_delete_attempts?: number;
          cloudinary_delete_error?: string | null;
          cloudinary_deleted_at?: string | null;
          cloudinary_delivery_type?: string;
          cloudinary_format?: string | null;
          cloudinary_public_id?: string | null;
          cloudinary_resource_type?: string;
          created_at?: string;
          created_by?: string | null;
          error_code?: string | null;
          hashtags?: string[];
          id?: string;
          ig_container_id?: string | null;
          ig_media_id?: string | null;
          instagram_account_id?: string;
          last_error?: string | null;
          locked_at?: string | null;
          match_mode?: string;
          max_attempts?: number;
          next_attempt_at?: string | null;
          permalink?: string | null;
          private_reply_template?: string | null;
          product_id?: string | null;
          public_reply_template?: string | null;
          publication_verified_at?: string | null;
          publish_started_at?: string | null;
          published_at?: string | null;
          published_reel_id?: string | null;
          scheduled_for?: string | null;
          share_to_feed?: boolean;
          status?: string;
          thumb_offset_ms?: number | null;
          title?: string | null;
          trigger_keywords?: string[];
          updated_at?: string;
          video_duration_sec?: number | null;
          video_height?: number | null;
          video_width?: number | null;
        };
        Relationships: [
          {
            foreignKeyName: "scheduled_reels_affiliate_link_product_fkey";
            columns: ["affiliate_link_id", "product_id"];
            isOneToOne: false;
            referencedRelation: "affiliate_links";
            referencedColumns: ["id", "product_id"];
          },
          {
            foreignKeyName: "scheduled_reels_automation_id_fkey";
            columns: ["automation_id"];
            isOneToOne: false;
            referencedRelation: "automations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "scheduled_reels_instagram_account_id_fkey";
            columns: ["instagram_account_id"];
            isOneToOne: false;
            referencedRelation: "instagram_accounts";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "scheduled_reels_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "products";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "scheduled_reels_published_reel_id_fkey";
            columns: ["published_reel_id"];
            isOneToOne: false;
            referencedRelation: "instagram_reels";
            referencedColumns: ["id"];
          },
        ];
      };
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      analytics_series: {
        Args: { p_from: string; p_to: string };
        Returns: {
          bucket: string;
          clicks: number;
          comments_matched: number;
          comments_received: number;
          product_page_clicks: number;
          product_views: number;
          replies_accepted: number;
          replies_failed: number;
          replies_uncertain: number;
        }[];
      };
      analytics_snapshot: {
        Args: never;
        Returns: {
          active_automations: number;
          archived_products: number;
          automations_on: boolean;
          instagram_accounts: number;
          pending_messages: number;
          products: number;
          published_products: number;
          reels: number;
          uncertain_messages: number;
        }[];
      };
      analytics_top_products: {
        Args: {
          p_from: string;
          p_limit?: number;
          p_offset?: number;
          p_sort?: string;
          p_to: string;
        };
        Returns: {
          clicks: number;
          name: string;
          product_code: string;
          product_id: string;
          product_page_clicks: number;
          product_views: number;
          replies_accepted: number;
          replies_failed: number;
          total_count: number;
        }[];
      };
      analytics_top_reels: {
        Args: { p_from: string; p_limit?: number; p_offset?: number; p_to: string };
        Returns: {
          caption: string | null;
          comments_matched: number;
          comments_received: number;
          comments_replied: number;
          permalink: string | null;
          published_at: string | null;
          reel_id: string;
          total_count: number;
        }[];
      };
      earnings_totals: {
        Args: { p_from: string; p_network?: string; p_to: string };
        Returns: { amount: number; entries: number; status: string }[];
      };
      import_earnings: {
        Args: { p_rows: Json };
        Returns: { added: number; updated: number }[];
      };
      product_click_count: { Args: { p_product_id: string }; Returns: number };
      record_shop_event: { Args: { p_code: string; p_event: string }; Returns: boolean };
      accept_webhook_events: {
        Args: { p_events: NonNullable<Json> };
        Returns: undefined;
      };
      record_function_call: {
        Args: { p_caller: string; p_failed: boolean; p_function: string };
        Returns: undefined;
      };
      review_message: { Args: { p_id: string; p_outcome: string }; Returns: undefined };
      retry_failed_message: { Args: { p_id: string }; Returns: undefined };
      record_admin_audit: {
        Args: {
          p_action: string;
          p_new_data?: Json;
          p_old_data?: Json;
          p_record_id?: string;
          p_table_name?: string;
        };
        Returns: undefined;
      };
      get_brand_config: {
        Args: never;
        Returns: { brand_logo_url: string; brand_name: string; tagline: string }[];
      };
      get_storage_health: {
        Args: never;
        Returns: {
          bucket_files: number;
          pending_images: number;
          ready_images: number;
          storage_limit_mb: number;
          tracked_bytes: number;
        }[];
      };
      get_retention_preview: {
        Args: never;
        Returns: {
          audit_retention_days: number;
          expired_audit_logs: number;
          expired_message_jobs: number;
          expired_message_logs: number;
          expired_webhook_events: number;
          messages_retention_days: number;
          webhooks_retention_days: number;
        }[];
      };
      purge_expired_event_data: {
        Args: never;
        Returns: {
          audit_logs_deleted: number;
          message_jobs_deleted: number;
          message_logs_deleted: number;
          webhook_events_deleted: number;
        }[];
      };
      get_system_health_details: {
        Args: never;
        Returns: {
          cron_available: boolean;
          cron_jobs: Json;
          failed_jobs: number;
          failed_jobs_24h: number;
          last_api_error: string | null;
          last_api_error_at: string | null;
          last_rate_limit_at: string | null;
          last_rate_limit_error: string | null;
          last_successful_webhook_at: string | null;
          last_webhook_at: string | null;
          last_worker_success_at: string | null;
          pending_jobs: number;
          processing_jobs: number;
          recent_webhook_failures_24h: number;
          stuck_events: number;
          stuck_jobs: number;
          uncertain_jobs: number;
        }[];
      };
      get_studio_health: {
        Args: never;
        Returns: {
          cleanup_due_count: number;
          failed_count: number;
          manual_cleanup_count: number;
          max_daily_reels: number;
          missed_window_hours: number;
          processing_stuck: number;
          retention_hours: number;
          scheduled_due_overdue: number;
          staging_bytes: number;
          staging_videos: number;
          studio_enabled: boolean;
          unknown_count: number;
        }[];
      };
      retry_reel_automation_activation: {
        Args: { p_scheduled_reel_id: string };
        Returns: {
          automation_activation_status: string;
          automation_id: string | null;
          error_message: string | null;
        }[];
      };
      begin_reel_publish: { Args: { p_attempt: number; p_id: string }; Returns: boolean };
      claim_scheduled_reels: {
        Args: { p_limit?: number; p_lock_timeout?: string; p_missed_window?: string };
        Returns: Database["public"]["Tables"]["scheduled_reels"]["Row"][];
      };
      list_cloudinary_videos_for_cleanup: {
        Args: { p_limit?: number };
        Returns: {
          cloudinary_delivery_type: string;
          cloudinary_format: string | null;
          cloudinary_public_id: string;
          id: string;
          ig_media_id: string | null;
          publication_verified_at: string | null;
          published_at: string | null;
          status: string;
        }[];
      };
      record_cloudinary_video_cleanup: {
        Args: { p_deleted: boolean; p_error?: string; p_id: string };
        Returns: undefined;
      };
      record_reel_publish_log: {
        Args: {
          p_details?: Json;
          p_message: string;
          p_scheduled_reel_id: string;
          p_status: string;
          p_step: string;
        };
        Returns: undefined;
      };
      record_reel_published: {
        Args: {
          p_caption?: string;
          p_ig_media_id: string;
          p_permalink?: string;
          p_published_at?: string;
          p_scheduled_reel_id: string;
          p_verified?: boolean;
        };
        Returns: {
          automation_activation_status: string;
          automation_id: string | null;
          publication_verified_at: string | null;
          published_reel_id: string;
        }[];
      };
      begin_message_send: { Args: { p_attempt: number; p_id: string }; Returns: boolean };
      finish_message: {
        Args: {
          p_attempt: number;
          p_details?: Json;
          p_error?: string;
          p_id: string;
          p_message_id?: string;
          p_pause_until?: string;
          p_reason_code: string;
          p_recipient_id?: string;
          p_retry_at?: string;
          p_status: string;
        };
        Returns: string;
      };
      ignore_webhook_event: {
        Args: { p_attempt: number; p_id: string; p_reason: string; p_reason_code: string };
        Returns: boolean;
      };
      load_comment_context: {
        Args: { p_account_id: string; p_comment_id: string; p_media_ids: string[] };
        Returns: Json;
      };
      queue_private_reply: {
        Args: {
          p_attempt: number;
          p_automation_id: string;
          p_event_id: string;
          p_expires_at: string;
          p_message_text: string;
          p_public_reply_text: string;
        };
        Returns: string;
      };
      claim_message_jobs: {
        Args: { p_lease?: string; p_limit?: number };
        Returns: {
          affiliate_link_id: string | null;
          attempts: number;
          automation_id: string | null;
          comment_id: string;
          completed_at: string | null;
          created_at: string;
          expires_at: string | null;
          id: string;
          idempotency_key: string;
          instagram_account_id: string;
          last_error: string | null;
          lease_expires_at: string | null;
          matched_keyword: string | null;
          max_attempts: number;
          message_type: string;
          meta_message_id: string | null;
          next_attempt_at: string;
          payload: NonNullable<Json>;
          product_id: string | null;
          reason_code: string | null;
          review_outcome: string | null;
          reviewed_at: string | null;
          reviewed_by: string | null;
          send_attempt: number | null;
          send_started_at: string | null;
          status: string;
          updated_at: string;
          webhook_event_id: string | null;
        }[];
        SetofOptions: {
          from: "*";
          to: "message_queue";
          isOneToOne: false;
          isSetofReturn: true;
        };
      };
      archive_product: {
        Args: { p_id: string; p_pause_automations?: boolean };
        Returns: number;
      };
      delete_product: { Args: { p_id: string }; Returns: string[] };
      duplicate_product: { Args: { p_id: string }; Returns: string };
      find_orphaned_product_images: {
        Args: { p_grace?: string; p_limit?: number };
        Returns: {
          image_id: string | null;
          reason: string;
          storage_path: string;
        }[];
      };
      get_public_page: {
        Args: never;
        Returns: { clicks_enabled: boolean; contact_email: string | null; enabled: boolean }[];
      };
      get_published_filters: {
        Args: never;
        Returns: { categories: string[]; retailers: string[] }[];
      };
      is_published_product_image: {
        Args: { p_name: string };
        Returns: boolean;
      };
      get_published_product: {
        Args: { p_code: string };
        Returns: {
          category: string | null;
          currency: string;
          description: string | null;
          display_price: number | null;
          image_path: string | null;
          is_featured: boolean;
          links: Json;
          name: string;
          original_price: number | null;
          price_last_verified_at: string | null;
          product_code: string;
          updated_at: string;
        }[];
      };
      get_published_products: {
        Args: {
          p_category?: string;
          p_featured_only?: boolean;
          p_limit?: number;
          p_offset?: number;
          p_query?: string;
          p_retailer?: string;
        };
        Returns: {
          category: string | null;
          currency: string;
          description: string | null;
          display_price: number | null;
          image_path: string | null;
          is_featured: boolean;
          links: Json;
          name: string;
          original_price: number | null;
          price_last_verified_at: string | null;
          product_code: string;
          total_count: number;
          updated_at: string;
        }[];
      };
      public_page_overview: {
        Args: never;
        Returns: {
          products_without_link: number;
          programs: Json;
          published_products: number;
        }[];
      };
      list_product_categories: { Args: never; Returns: string[] };
      restore_product: { Args: { p_id: string }; Returns: undefined };
      search_affiliate_links: {
        Args: {
          p_channel?: string;
          p_is_active?: boolean;
          p_limit?: number;
          p_network?: string;
          p_offset?: number;
          p_product_id?: string;
          p_query?: string;
          p_retailer?: string;
          p_sort?: string;
          p_verification?: string;
        };
        Returns: {
          active_automations: number;
          affiliate_network: string;
          affiliate_url: string;
          allowed_channels: string[];
          commission_rate: number | null;
          display_price: number | null;
          id: string;
          is_active: boolean;
          last_verified_at: string | null;
          notes: string | null;
          original_url: string;
          price_last_verified_at: string | null;
          product_archived_at: string | null;
          product_code: string;
          product_id: string;
          product_name: string;
          retailer: string;
          total_count: number;
          updated_at: string;
          verification_status: string;
        }[];
      };
      search_instagram_media: {
        Args: {
          p_account_id?: string;
          p_automation?: string;
          p_availability?: string;
          p_limit?: number;
          p_offset?: number;
          p_product_id?: string;
          p_query?: string;
          p_sort?: string;
          p_type?: string;
          p_unlinked?: boolean;
        };
        Returns: {
          caption: string | null;
          enabled_automations: number;
          id: string;
          is_comment_enabled: boolean | null;
          media_product_type: string | null;
          media_type: string;
          media_url: string | null;
          missing_since: string | null;
          permalink: string | null;
          product_archived_at: string | null;
          product_code: string | null;
          product_id: string | null;
          product_name: string | null;
          published_at: string | null;
          thumbnail_url: string | null;
          total_automations: number;
          total_count: number;
        }[];
      };
      search_products: {
        Args: {
          p_category?: string;
          p_limit?: number;
          p_max_price?: number;
          p_min_price?: number;
          p_offset?: number;
          p_query?: string;
          p_retailer?: string;
          p_sort?: string;
          p_status?: string;
        };
        Returns: {
          active_automations: number;
          archived_at: string | null;
          category: string | null;
          created_at: string;
          currency: string;
          display_price: number | null;
          id: string;
          image_id: string | null;
          image_path: string | null;
          image_url: string | null;
          is_active: boolean;
          is_featured: boolean;
          is_public: boolean;
          is_published: boolean;
          name: string;
          original_price: number | null;
          price_last_verified_at: string | null;
          product_code: string;
          retailers: string[];
          slug: string;
          total_count: number;
          updated_at: string;
        }[];
      };
    };
    Enums: {
      [_ in never]: never;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">;

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">];

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R;
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R;
      }
      ? R
      : never
    : never;

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I;
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I;
      }
      ? I
      : never
    : never;

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U;
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U;
      }
      ? U
      : never
    : never;

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    keyof DefaultSchema["Enums"] | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never;

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    keyof DefaultSchema["CompositeTypes"] | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never;

export const Constants = {
  public: {
    Enums: {},
  },
} as const;

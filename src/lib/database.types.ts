export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export interface Database {
  public: {
    Tables: {
      couple_members: {
        Row: {
          couple_id: string;
          user_id: string;
          created_at: string;
        };
        Insert: {
          couple_id: string;
          user_id: string;
          created_at?: string;
        };
        Update: {
          couple_id?: string;
          user_id?: string;
          created_at?: string;
        };
        Relationships: [];
      };
      couples: {
        Row: {
          id: string;
          invite_code: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          invite_code: string;
          created_at?: string;
        };
        Update: {
          id?: string;
          invite_code?: string;
          created_at?: string;
        };
        Relationships: [];
      };
      pings: {
        Row: {
          id: string;
          couple_id: string;
          sender_id: string;
          receiver_id: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          couple_id: string;
          sender_id: string;
          receiver_id: string;
          created_at?: string;
        };
        Update: {
          id?: string;
          couple_id?: string;
          sender_id?: string;
          receiver_id?: string;
          created_at?: string;
        };
        Relationships: [];
      };
      push_tokens: {
        Row: {
          user_id: string;
          expo_push_token: string;
          updated_at: string;
        };
        Insert: {
          user_id: string;
          expo_push_token: string;
          updated_at?: string;
        };
        Update: {
          user_id?: string;
          expo_push_token?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
    };
    Views: Record<string, never>;
    Functions: {
      create_couple: {
        Args: { p_invite_code: string };
        Returns: string;
      };
      join_couple: {
        Args: { p_invite_code: string };
        Returns: string;
      };
    };
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
}
